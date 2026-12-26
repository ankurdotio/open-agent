import type { RequestHandler, Response } from 'express';
import { matchedData } from 'express-validator';
import { chatDAO } from '../DAO/chat.dao.js';
import type { ChatDAO } from '../DAO/chat.dao.js';
import { messageDAO } from '../DAO/message.dao.js';
import type { MessageDAO } from '../DAO/message.dao.js';
import { streamAgentReply } from '../agent/streamAgentReply.js';
import type { buildAgent } from '../agent/agent.js';
import { fallbackTitle, generateTitle } from '../agent/titleAgent.js';
import type { TitleAgent } from '../agent/titleAgent.js';
import { DEFAULT_CHAT_TITLE } from '../models/chat.model.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { startSsePing, writeSseEvent } from '../utils/sse.js';
import { projectDAO } from '../DAO/project.dao.js';
import type { ProjectDAO } from '../DAO/project.dao.js';
type Agent = ReturnType<typeof buildAgent>;
type AgentGetter = (disabledTools: readonly string[],projectInstruction?:string) => Agent;
type TitleAgentGetter = () => TitleAgent;

const TITLE_TIMEOUT_MS = 10_000;

/**
 * Tracks conversations that currently have an active generation request.
 * Shared by all ChatController instances in this Node.js process.
 */
const activeGenerationChats = new Set<string>();

function isOpen(res: Response): boolean {
  return !res.destroyed && !res.writableEnded;
}

/** Handles owner-scoped conversations and their server-sent assistant replies. */
export class ChatController {
  constructor(
    private readonly getAgent: AgentGetter,
    private readonly getTitleAgent: TitleAgentGetter,
    private readonly chats: ChatDAO = chatDAO,
    private readonly messages: MessageDAO = messageDAO,
    private readonly projects: ProjectDAO = projectDAO,
  ) {}

  /** Lists the signed-in user's recent conversations. */
  list: RequestHandler = async (req, res) => {
    const conversations = await this.chats.listByUser(req.userId!);
    sendSuccess(res, 200, 'Conversations retrieved', { conversations });
  };

  /** Lists all conversations belonging to a project owned by the signed-in user. */
  listByProject: RequestHandler = async (req, res) => {
    const { projectId, page: requestedPage, limit: requestedLimit } =
      matchedData<{
        projectId: string;
        page?: number;
        limit?: number;
      }>(req);

    const page = Math.max(1, requestedPage ?? 1);
    const limit = Math.min(100, Math.max(1, requestedLimit ?? 20));

    const userId = req.userId!;

    const project = await this.projects.findProjectById(projectId, userId);

    if (!project) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
    }

    const { conversations, total } = await this.chats.listByProject(
      projectId,
      userId,
      page,
      limit,
    );

    sendSuccess(res, 200, 'Project conversations retrieved', {
      conversations,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasMore: page * limit < total,
      },
    });
  };

  /** Returns a conversation only when it belongs to the signed-in user. */
  get: RequestHandler = async (req, res) => {
    const { conversationId } = matchedData<{ conversationId: string }>(req);
    const conversation = await this.findOwned(conversationId, req.userId!);
    sendSuccess(res, 200, 'Conversation retrieved', { conversation });
  };

  /** Renames a conversation owned by the signed-in user. */
  rename: RequestHandler = async (req, res) => {
    const { conversationId, title } = matchedData<{ conversationId: string; title: string }>(req);
    const conversation = await this.chats.updateTitleForUser(conversationId, req.userId!, title);
    if (!conversation) throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    sendSuccess(res, 200, 'Conversation renamed', { conversation });
  };

  /** Replaces the tool settings for a conversation owned by the caller. */
  updateTools: RequestHandler = async (req, res) => {
    const { conversationId, disabledTools } = matchedData<{
      conversationId: string;
      disabledTools: string[];
    }>(req);
    const conversation = await this.chats.updateToolsForUser(conversationId, req.userId!, disabledTools);
    if (!conversation) throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    sendSuccess(res, 200, 'Conversation tools updated', { conversation });
  };

  /** Lists chronological messages after checking conversation ownership. */
  listMessages: RequestHandler = async (req, res) => {
    const { conversationId } = matchedData<{ conversationId: string }>(req);
    await this.findOwned(conversationId, req.userId!);
    const messages = await this.messages.listByChat(conversationId);
    sendSuccess(res, 200, 'Messages retrieved', { messages });
  };

  /** Continues the given conversation, or starts one when no id is sent, and streams the reply as SSE. */
  sendMessage: RequestHandler = async (req, res) => {
    const {
      content,
      conversationId,
      disabledTools: initialTools,
      projectId,
    } = matchedData<{
      content: string;
      conversationId?: string;
      disabledTools?: string[];
      projectId?: string;
    }>(req);
    const userId = req.userId!;

    if (conversationId && initialTools !== undefined) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Update existing chat tools using the tools endpoint');
    }

    const existing = conversationId ? await this.findOwned(conversationId, userId) : undefined;
    if (existing && projectId) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Cannot assign a project when continuing an existing conversation',
      );
    }

    const disabledTools = existing?.disabledTools ?? initialTools ?? [];

    let projectInstructions: string | undefined;

    const activeProjectId = existing?.projectId?.toString() ?? projectId;

    if (activeProjectId) {
      const project = await this.projects.findProjectById(activeProjectId, userId);

      if (!project) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
      }

      if (typeof project.instructions === 'string') {
        projectInstructions = project.instructions;
      }
    }
    // Build the agent before creating a chat so configuration errors leave no empty conversation.
    const agent = this.getAgent(disabledTools, projectInstructions);
    const chat = existing ?? await this.chats.create(userId, disabledTools, projectId);

    if (!chat) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
    }

    const chatId = chat._id.toString();

    // Acquire the in-process generation guard synchronously.
    if (activeGenerationChats.has(chatId)) {
      throw new AppError(
        409,
        'GENERATION_IN_PROGRESS',
        'A reply is already being generated for this conversation',
      );
    }

    activeGenerationChats.add(chatId);

    const abortController = new AbortController();
    let titleTask: Promise<string | undefined> | undefined;

    try {
      await this.messages.create({ chatId, userId, role: 'user', content });

      // Update chat activity as soon as the user's message is saved.
      await this.chats.touch(chatId);

      const recentMessages = await this.messages.findRecentForChat(chatId, 20);

      const history = recentMessages.map((message) => ({
        role: message.role,
        content: message.content,
      }));

      res.status(200).set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();

      const onClose = () => {
        if (!res.writableEnded) abortController.abort();
      };

      res.on('close', onClose);
      const stopPing = startSsePing(res);

      writeSseEvent(res, { type: 'conversation', conversationId: chatId, title: chat.title });

      try {
        for await (const event of streamAgentReply(agent, history, abortController.signal)) {
          if (event.type === 'done') {
            const assistantMessage = await this.messages.create({
              chatId,
              userId,
              role: 'assistant',
              content: event.text,
              toolsUsed: event.toolsUsed,
              ...(event.usage ? { usage: event.usage } : {}),
            });

            // Generate the title only after the first successful assistant reply.
            if (chat.title === DEFAULT_CHAT_TITLE) {
              titleTask = this.nameConversation(chatId, event.text);
            }

            writeSseEvent(res, {
              type: 'done',
              messageId: assistantMessage._id.toString(),
              text: event.text,
              toolsUsed: event.toolsUsed,
              ...(event.usage ? { usage: event.usage } : {}),
            });
            break;
          }

          writeSseEvent(res, event);
        }
      } catch (error) {
        if (!abortController.signal.aborted && isOpen(res)) {
          console.error(error);
          writeSseEvent(res, {
            type: 'error',
            message: "The assistant couldn't reply. Please try again.",
          });
        }
      } finally {
        const title = await titleTask;
        if (title && isOpen(res)) {
          writeSseEvent(res, { type: 'title', conversationId: chatId, title });
        }

        stopPing();
        res.off('close', onClose);

        if (isOpen(res)) res.end();
      }
    } finally {
      // Always release the guard, even if saving or generation fails.
      activeGenerationChats.delete(chatId);
    }
  };

  /** Regenerates the latest assistant answer without creating another message. */
  regenerate: RequestHandler = async (req, res) => {
    const { conversationId } = matchedData<{ conversationId: string }>(req);
    const userId = req.userId!;

    const chat = await this.findOwned(conversationId, userId);

    // Acquire the in-process generation guard synchronously.
    if (activeGenerationChats.has(conversationId)) {
      throw new AppError(
        409,
        'GENERATION_IN_PROGRESS',
        'A reply is already being generated for this conversation',
      );
    }

    activeGenerationChats.add(conversationId);

    const abortController = new AbortController();

    try {
      // Read one snapshot while this request owns the generation guard.
      const recentMessages = await this.messages.findRecentForChat(conversationId, 21);
      const latestPair = recentMessages.slice(-2);

      if (latestPair.length !== 2 || latestPair[0].role !== 'user' || latestPair[1].role !== 'assistant') {
        throw new AppError(
          400,
          'INVALID_REGENERATION',
          'Only the latest completed assistant answer can be regenerated',
        );
      }

      const [userMessage, assistantMessage] = latestPair;
      const agent = this.getAgent(chat.disabledTools);

      // Keep the latest user prompt in history, but exclude its old assistant answer.
      const history = recentMessages.slice(0, -1).map((message) => ({
        role: message.role,
        content: message.content,
      }));

      res.status(200).set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();

      const onClose = () => {
        if (!res.writableEnded) abortController.abort();
      };

      res.on('close', onClose);
      const stopPing = startSsePing(res);

      try {
        for await (const event of streamAgentReply(agent, history, abortController.signal)) {
          if (event.type === 'done') {
            // Verify that the conversation still has the pair we originally read.
            const currentPair = await this.messages.findRecentForChat(conversationId, 2);

            if (
              currentPair.length !== 2 ||
              currentPair[0]._id.toString() !== userMessage._id.toString() ||
              currentPair[1]._id.toString() !== assistantMessage._id.toString()
            ) {
              writeSseEvent(res, {
                type: 'error',
                message: 'The conversation changed. Please try again.',
              });
              break;
            }

            const updatedMessage = await this.messages.updateAssistantForRegeneration({
              messageId: assistantMessage._id.toString(),
              chatId: conversationId,
              userId,
              content: event.text,
              toolsUsed: event.toolsUsed,
              usage: event.usage,
            });

            if (!updatedMessage) {
              writeSseEvent(res, {
                type: 'error',
                message: 'The assistant answer could not be updated. Please try again.',
              });
              break;
            }

            try {
              await this.chats.touch(conversationId);
            } catch (error) {
              console.error('Failed to update conversation activity.', error);
            }

            writeSseEvent(res, {
              type: 'done',
              messageId: updatedMessage._id.toString(),
              text: event.text,
              toolsUsed: event.toolsUsed,
              ...(updatedMessage.usage ? { usage: updatedMessage.usage } : {}),
            });
            break;
          }

          writeSseEvent(res, event);
        }
      } catch (error) {
        if (!abortController.signal.aborted && isOpen(res)) {
          console.error(error);
          writeSseEvent(res, {
            type: 'error',
            message: "The assistant couldn't reply. Please try again.",
          });
        }
      } finally {
        stopPing();
        res.off('close', onClose);

        if (isOpen(res)) res.end();
      }
    } finally {
      // Always release the guard, even if validation or generation fails.
      activeGenerationChats.delete(conversationId);
    }
  };

  /**
 * Assigns a conversation to a project owned by the signed-in user.
 */
  assignToProject: RequestHandler = async (req, res) => {
    const { conversationId, projectId } = matchedData<{
      conversationId: string;
      projectId: string;
    }>(req);

    const userId = req.userId!;

    // Verify conversation ownership.
    await this.findOwned(conversationId, userId);

    // Verify project ownership.
    const project = await this.projects.findProjectById(projectId, userId);

    if (!project) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
    }

    const conversation = await this.chats.assignChatToProject(
      conversationId,
      projectId,
      userId
    );

    if (!conversation) {
      throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    }

    sendSuccess(res, 200, 'Conversation assigned to project', { conversation });
  };

  /**
 * Removes a conversation from its assigned project.
 */
  removeFromProject: RequestHandler = async (req, res) => {
    const { conversationId } = matchedData<{
      conversationId: string;
    }>(req);

    const userId = req.userId!;

    await this.findOwned(conversationId, userId);

    const conversation = await this.chats.removeChatFromProject(
      conversationId,
      userId
    );

    if (!conversation) {
      throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    }

    sendSuccess(res, 200, 'Conversation removed from project', { conversation });
  };

  /** Finds the user's conversation; other users' conversations are reported as not found. */
  private async findOwned(conversationId: string, userId: string) {
    const chat = await this.chats.findByIdForUser(conversationId, userId);
    if (!chat) throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    return chat;
  }

  /** Saves a title from the title agent, or from the first message if the agent fails; never rejects. */
  private async nameConversation(chatId: string, assistantReply: string): Promise<string | undefined> {
    let title: string;
    let firstMessage: string;

    try {
      const message = await this.messages.findFirstUserMessage(chatId);

      if (!message) {
        return undefined;
      }

      firstMessage = message.content;
    } catch (error) {
      console.error('Failed to retrieve the first user message.', error);
      return undefined;
    }
    const context = `User: ${firstMessage}\nAssistant: ${assistantReply}`;
    try {
      title = await generateTitle(this.getTitleAgent(), context, AbortSignal.timeout(TITLE_TIMEOUT_MS));
    } catch (error) {
      console.error('Title generation failed; using the first message instead.', error);
      title = fallbackTitle(firstMessage);
    }
    try {
      const updatedChat = await this.chats.updateTitleIfCurrent(chatId, DEFAULT_CHAT_TITLE, title);
      return updatedChat?.title;
    } catch (error) {
      console.error(error);
      return undefined;
    }
  }
}
