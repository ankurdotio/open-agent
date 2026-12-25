import type { Request, RequestHandler, Response } from 'express';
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
import {
  getWriteReservationSignal,
  withWriteFence,
} from '../middleware/auth.middleware.js';

type Agent = ReturnType<typeof buildAgent>;
type AgentGetter = (disabledTools: readonly string[]) => Agent;
type TitleAgentGetter = () => TitleAgent;

const TITLE_TIMEOUT_MS = 10_000;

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
    const conversation = await withWriteFence(req, (session) =>
      this.chats.updateTitleForUser(conversationId, req.userId!, title, session),
    );
    if (!conversation) throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    sendSuccess(res, 200, 'Conversation renamed', { conversation });
  };

  /** Replaces the tool settings for a conversation owned by the caller. */
  updateTools: RequestHandler = async (req, res) => {
    const { conversationId, disabledTools } = matchedData<{
      conversationId: string;
      disabledTools: string[];
    }>(req);
    const conversation = await withWriteFence(req, (session) =>
      this.chats.updateToolsForUser(conversationId, req.userId!, disabledTools, session),
    );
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
    } = matchedData<{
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
    const reservationSignal = getWriteReservationSignal(req);
    // Build the agent before creating a chat so configuration errors leave no empty conversation.
    const agent = this.getAgent(disabledTools);
    const chat =
      existing ??
      (await withWriteFence(req, (session) => this.chats.create(userId, disabledTools, session)));
    const chatId = chat._id.toString();
    await withWriteFence(req, (session) =>
      this.messages.create({ chatId, userId, role: 'user', content }, session),
    );

    // Update chat activity as soon as the user's message is saved.
    await withWriteFence(req, (session) => this.chats.touch(chatId, session));

    const recentMessages = await this.messages.findRecentForChat(chatId, 20);

    const history = recentMessages.map((message) => ({
      role: message.role,
      content: message.content,
    }));
    // Generate the conversation title after the first successful assistant reply.
    let titleTask: Promise<string | undefined> | undefined;

    res.status(200).set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    const abortController = new AbortController();
    const onReservationLost = () => abortController.abort();
    if (reservationSignal.aborted) {
      abortController.abort();
    } else {
      reservationSignal.addEventListener('abort', onReservationLost, { once: true });
    }
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on('close', onClose);
    const stopPing = startSsePing(res);
    writeSseEvent(res, { type: 'conversation', conversationId: chatId, title: chat.title });

    try {
      for await (const event of streamAgentReply(agent, history, abortController.signal)) {
        if (event.type === 'done') {
          const assistantMessage = await withWriteFence(req, (session) =>
            this.messages.create(
              {
                chatId,
                userId,
                role: 'assistant',
                content: event.text,
                toolsUsed: event.toolsUsed,
                ...(event.usage ? { usage: event.usage } : {}),
              },
              session,
            ),
          );
          if (chat.title === DEFAULT_CHAT_TITLE) {
            titleTask = this.nameConversation(req, chatId, event.text);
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
      let title: string | undefined;
      try {
        title = await titleTask;
      } catch (error) {
        console.error('Failed to generate conversation title.', error);
      }

      if (title && isOpen(res)) writeSseEvent(res, { type: 'title', conversationId: chatId, title });
      stopPing();
      res.off('close', onClose);
      reservationSignal.removeEventListener('abort', onReservationLost);
      if (isOpen(res)) res.end();
    }
  };

  /** Finds the user's conversation; other users' conversations are reported as not found. */
  private async findOwned(conversationId: string, userId: string) {
    const chat = await this.chats.findByIdForUser(conversationId, userId);
    if (!chat) throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    return chat;
  }

  /** Saves a title from the title agent, or from the first message if the agent fails; never rejects. */
  private async nameConversation(
    req: Request,
    chatId: string,
    assistantReply: string,
  ): Promise<string | undefined> {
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
      const updatedChat = await withWriteFence(req, (session) =>
        this.chats.updateTitleIfCurrent(chatId, DEFAULT_CHAT_TITLE, title, session),
      );
      return updatedChat?.title;
    } catch (error) {
      console.error(error);
      return undefined;
    }
  }
}
