
import type { RequestHandler } from 'express';
import { matchedData } from 'express-validator';
import { ChatModel } from '../models/chat.model.js';
import { UserModel } from '../models/user.model.js';
import { messageDAO } from '../DAO/message.dao.js';
import type { MessageDAO } from '../DAO/message.dao.js';
import { sharedChatDAO } from '../DAO/sharedChat.dao.js';
import type { SharedChatDAO } from '../DAO/sharedChat.dao.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/apiResponse.js';

const MAX_SNAPSHOT_SIZE = 1024 * 1024;

function notFound(): AppError {
  return new AppError(404, 'SHARED_CHAT_NOT_FOUND', 'Shared conversation not found');
}

/** Handles creation and retrieval of shared conversation snapshots. */
export class SharedChatController {
  constructor(
    private readonly messages: MessageDAO = messageDAO,
    private readonly shares: SharedChatDAO = sharedChatDAO,
  ) {}

  /** Creates or refreshes a share for an owned conversation. */
  create: RequestHandler = async (req, res) => {
    const { conversationId } = matchedData<{ conversationId: string }>(req);
    const userId = req.userId!;

    const chat = await ChatModel.findOne({
      _id: conversationId,
      userId,
    }).exec();

    if (!chat) {
      throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    }

    const messages = await this.messages.listByChat(conversationId);

    const snapshot = messages.map((message) => ({
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
    }));

    const snapshotSize = Buffer.byteLength(
      JSON.stringify({
        title: chat.title,
        messages: snapshot,
      }),
      'utf8',
    );

    if (snapshotSize > MAX_SNAPSHOT_SIZE) {
      throw new AppError(
        413,
        'SHARED_CHAT_TOO_LARGE',
        'This conversation is too large to share. Please shorten its content and try again.',
      );
    }

    const share = await this.shares.createOrUpdate({
      userId,
      chatId: conversationId,
      title: chat.title,
      messages: snapshot,
    });

    sendSuccess(res, 200, 'Conversation shared', {
      shareId: share.shareId,
    });
  };

  /** Lists only the authenticated user's shared conversations. */
  list: RequestHandler = async (req, res) => {
    const shares = await this.shares.listByUser(req.userId!);

    const sharedChats = shares.map((share) => ({
      shareId: share.shareId,
      title: share.title,
      createdAt: share.createdAt,
      updatedAt: share.updatedAt,
    }));

    sendSuccess(res, 200, 'Shared conversations retrieved', {
      sharedChats,
    });
  };

  /** Deletes a share only when it belongs to the authenticated user. */
  delete: RequestHandler = async (req, res) => {
    const { shareId } = matchedData<{ shareId: string }>(req);

    const deleted = await this.shares.deleteByShareIdForUser(
      shareId,
      req.userId!,
    );

    if (!deleted) throw notFound();

    sendSuccess(res, 200, 'Shared conversation deleted', {});
  };

  /** Returns an allowlisted snapshot without exposing internal identifiers. */
  getPublic: RequestHandler = async (req, res) => {
    const { shareId } = matchedData<{ shareId: string }>(req);

    res.setHeader('Cache-Control', 'no-store');

    const share = await this.shares.findByShareId(shareId);

    if (!share) throw notFound();

    const [chat, user] = await Promise.all([
      ChatModel.findOne({
        _id: share.chatId,
        userId: share.userId,
      }).select('_id').exec(),
      UserModel.exists({ _id: share.userId }),
    ]);

    if (!chat || !user) throw notFound();

    const publicMessages = share.messages.map((message) => ({
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
    }));

    sendSuccess(res, 200, 'Shared conversation retrieved', {
      title: share.title,
      messages: publicMessages,
    });
  };
}
