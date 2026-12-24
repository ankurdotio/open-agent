import { randomUUID } from 'node:crypto';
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

type Agent = ReturnType<typeof buildAgent>;
type AgentGetter = (disabledTools: readonly string[]) => Agent;
type TitleAgentGetter = () => TitleAgent;

const TITLE_TIMEOUT_MS = 10_000;
const GENERATION_LEASE_MS = 120_000;
const GENERATION_RENEW_INTERVAL_MS = 30_000;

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
  ) {}

  /** Lists the signed-in user's recent conversations. */
  list: RequestHandler = async (req, res) => {
    const conversations = await this.chats.listByUser(req.userId!);
    sendSuccess(res, 200, 'Conversations retrieved', { conversations });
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
    const { conversationId, disabledTools } = matchedData<{ conversationId: string; disabledTools: string[] }>(req);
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

  /** Continues a conversation, or starts one, and streams the assistant reply. */
  sendMessage: RequestHandler = async (req, res) => {
    const { content, conversationId, disabledTools: initialTools } = matchedData<{
      content: string;
      conversationId?: string;
      disabledTools?: string[];
    }>(req);
    const userId = req.userId!;

    if (conversationId && initialTools !== undefined) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Update existing chat tools using the tools endpoint');
    }

    const existing = conversationId ? await this.findOwned(conversationId, userId) : undefined;
    const disabledTools = existing?.disabledTools ?? initialTools ?? [];

    // Build the agent before creating a chat so configuration errors leave no empty conversation.
    const agent = this.getAgent(disabledTools);
    const chat = existing ?? await this.chats.create(userId, disabledTools);

    const chatId = chat._id.toString();
    const generationId = await this.acquireGenerationLock(chatId);

    try {
      await this.messages.create({ chatId, userId, role: 'user', content });
      await this.chats.touch(chatId);

      const recentMessages = await this.messages.findRecentForChat(chatId, 20);
      const history = recentMessages.map((message) => ({
        role: message.role,
        content: message.content,
      }));

      await this.streamReply(res, chat, userId, history, agent, generationId);
    } finally {
      await this.releaseGenerationLock(chatId, generationId);
    }
  };

  /** Edits the latest user message and streams a replacement assistant reply. */
  editMessage: RequestHandler = async (req, res) => {
    const { conversationId, messageId, content } = matchedData<{
      conversationId: string;
      messageId: string;
      content: string;
    }>(req);
    const userId = req.userId!;
    const chat = await this.findOwned(conversationId, userId);
    const agent = this.getAgent(chat.disabledTools ?? []);
    const chatId = chat._id.toString();
    const generationId = await this.acquireGenerationLock(chatId);

    try {
      const latestMessage = await this.messages.findLatestUserMessage(chatId);

      if (
        !latestMessage ||
        latestMessage._id.toString() !== messageId ||
        latestMessage.userId.toString() !== userId
      ) {
        throw new AppError(
          409,
          'MESSAGE_NOT_EDITABLE',
          'Only the latest user message in this conversation can be edited',
        );
      }

      const updatedMessage = await this.messages.updateUserMessage(
        messageId,
        chatId,
        userId,
        content,
      );

      if (!updatedMessage) {
        throw new AppError(409, 'MESSAGE_NOT_EDITABLE', 'This message can no longer be edited');
      }

      await this.messages.deleteAssistantRepliesAfter(
        chatId,
        updatedMessage.createdAt,
        updatedMessage._id.toString(),
      );
      await this.chats.touch(chatId);

      const recentMessages = await this.messages.findRecentForChat(chatId, 20);
      const history = recentMessages.map((message) => ({
        role: message.role,
        content: message.content,
      }));

      await this.streamReply(res, chat, userId, history, agent, generationId);
    } finally {
      await this.releaseGenerationLock(chatId, generationId);
    }
  };

  /** Acquires an exclusive generation lease for a conversation. */
  private async acquireGenerationLock(chatId: string): Promise<string> {
    const generationId = randomUUID();
    const acquired = await this.chats.acquireGenerationLock(
      chatId,
      generationId,
      GENERATION_LEASE_MS,
    );

    if (!acquired) {
      throw new AppError(
        409,
        'GENERATION_IN_PROGRESS',
        'A response is already being generated for this conversation',
      );
    }

    return generationId;
  }

  /** Releases a generation lease without affecting another request's lock. */
  private async releaseGenerationLock(chatId: string, generationId: string): Promise<void> {
    try {
      await this.chats.releaseGenerationLock(chatId, generationId);
    } catch (error) {
      console.error('Failed to release conversation generation lock.', error);
    }
  }

  /** Streams an assistant reply while renewing the conversation's generation lease. */
  private async streamReply(
    res: Response,
    chat: NonNullable<Awaited<ReturnType<ChatDAO['findByIdForUser']>>>,
    userId: string,
    history: { role: 'user' | 'assistant'; content: string }[],
    agent: Agent,
    generationId: string,
  ): Promise<void> {
    const chatId = chat._id.toString();
    let titleTask: Promise<string | undefined> | undefined;
    let lockLost = false;
    let stopPing = () => {};

    const abortController = new AbortController();

    const heartbeat = setInterval(() => {
      void this.chats
        .renewGenerationLock(chatId, generationId, GENERATION_LEASE_MS)
        .then((renewed) => {
          if (!renewed) {
            lockLost = true;
            abortController.abort();
          }
        })
        .catch((error: unknown) => {
          console.error('Failed to renew conversation generation lock.', error);
          lockLost = true;
          abortController.abort();
        });
    }, GENERATION_RENEW_INTERVAL_MS);

    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };

    try {
      res.status(200).set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();
      res.on('close', onClose);
      stopPing = startSsePing(res);

      writeSseEvent(res, {
        type: 'conversation',
        conversationId: chatId,
        title: chat.title,
      });

      for await (const event of streamAgentReply(agent, history, abortController.signal)) {
        if (lockLost || abortController.signal.aborted) break;

        if (event.type === 'done') {
          const renewed = await this.chats.renewGenerationLock(
            chatId,
            generationId,
            GENERATION_LEASE_MS,
          );

          if (!renewed) {
            lockLost = true;
            break;
          }

          const assistantMessage = await this.messages.create({
            chatId,
            userId,
            role: 'assistant',
            content: event.text,
            toolsUsed: event.toolsUsed,
            ...(event.usage ? { usage: event.usage } : {}),
          });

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

      if (lockLost && isOpen(res)) {
        writeSseEvent(res, {
          type: 'error',
          message: 'The response was interrupted. Please try again.',
        });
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

      clearInterval(heartbeat);
      stopPing();
      res.off('close', onClose);

      if (isOpen(res)) res.end();
    }
  }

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

      if (!message) return undefined;
      firstMessage = message.content;
    } catch (error) {
      console.error('Failed to retrieve the first user message.', error);
      return undefined;
    }

    const context = `User: ${firstMessage}\nAssistant: ${assistantReply}`;

    try {
      title = await generateTitle(
        this.getTitleAgent(),
        context,
        AbortSignal.timeout(TITLE_TIMEOUT_MS),
      );
    } catch (error) {
      console.error('Title generation failed; using the first message instead.', error);
      title = fallbackTitle(firstMessage);
    }

    try {
      const updatedChat = await this.chats.updateTitleIfCurrent(
        chatId,
        DEFAULT_CHAT_TITLE,
        title,
      );
      return updatedChat?.title;
    } catch (error) {
      console.error(error);
      return undefined;
    }
  }
}
