import type { RequestHandler, Response } from 'express';
import { matchedData } from 'express-validator';
import { chatDAO, type ChatDAO } from '../DAO/chat.dao.js';
import { messageDAO, type MessageDAO } from '../DAO/message.dao.js';
import { sharedChatDAO, type SharedChatDAO } from '../DAO/sharedChat.dao.js';
import { userDAO, type UserDAO } from '../DAO/user.dao.js';
import { MAX_SHARED_SNAPSHOT_BYTES, type SharedMessage } from '../models/sharedChat.model.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/apiResponse.js';

/** Messages are read in batches so a huge chat is never loaded all at once. */
const SNAPSHOT_BATCH_SIZE = 200;

interface ShareLinkView {
  shareId: string;
  chatId: string;
  title: string;
  path: string;
  createdAt: Date;
  updatedAt: Date;
}

function toShareLinkView(share: {
  shareId: string;
  chatId: { toString(): string };
  title: string;
  createdAt: Date;
  updatedAt: Date;
}): ShareLinkView {
  return {
    shareId: share.shareId,
    chatId: share.chatId.toString(),
    title: share.title,
    path: `/share/${share.shareId}`,
    createdAt: share.createdAt,
    updatedAt: share.updatedAt,
  };
}

function snapshotTooLarge(): AppError {
  return new AppError(
    413,
    'SHARED_SNAPSHOT_TOO_LARGE',
    'This chat is too large to share as one link. Start a shorter chat and share that instead.',
  );
}

/** Manages share links: owner-only create/list/delete and the public snapshot. */
export class ShareController {
  constructor(
    private readonly shares: SharedChatDAO = sharedChatDAO,
    private readonly chats: ChatDAO = chatDAO,
    private readonly messages: MessageDAO = messageDAO,
    private readonly users: UserDAO = userDAO,
  ) {}

  /**
   * Creates the chat's share link, or refreshes its snapshot when sharing
   * again. Only role, content and timestamps are copied, never tool steps,
   * sources, usage or any other message metadata.
   */
  create: RequestHandler = async (req, res) => {
    const { chatId } = matchedData<{ chatId: string }>(req);
    const chat = await this.chats.findByIdForUser(chatId, req.userId!);
    if (!chat) throw new AppError(404, 'CHAT_NOT_FOUND', 'Chat not found');

    const snapshot: SharedMessage[] = [];
    let serializedBytes = Buffer.byteLength(JSON.stringify({ title: chat.title }), 'utf8');
    let after: { createdAt: Date; id: string } | undefined;
    for (;;) {
      const batch = await this.messages.listBatchByChatForUser(
        chatId,
        req.userId!,
        SNAPSHOT_BATCH_SIZE,
        after,
      );
      for (const message of batch) {
        const entry: SharedMessage = {
          role: message.role,
          content: message.content,
          createdAt: message.createdAt,
        };
        serializedBytes += Buffer.byteLength(JSON.stringify(entry), 'utf8');
        // Never silently omit messages: an oversized chat is refused whole.
        if (serializedBytes > MAX_SHARED_SNAPSHOT_BYTES) throw snapshotTooLarge();
        snapshot.push(entry);
      }
      if (batch.length < SNAPSHOT_BATCH_SIZE) break;
      const last = batch[batch.length - 1];
      after = { createdAt: last.createdAt, id: last.id as string };
    }

    const share = await this.shares.upsertForUser({
      userId: req.userId!,
      chatId,
      title: chat.title,
      messages: snapshot,
    });
    sendSuccess(res, 201, 'Share link created', {
      share: { ...toShareLinkView(share), messageCount: snapshot.length },
    });
  };

  /** Lists the signed-in user's share links. */
  list: RequestHandler = async (req, res) => {
    const shares = await this.shares.listByUser(req.userId!);
    sendSuccess(res, 200, 'Share links retrieved', { shares: shares.map(toShareLinkView) });
  };

  /** Deletes a share link, returning 404 for another user's link. */
  remove: RequestHandler = async (req, res) => {
    const { shareId } = matchedData<{ shareId: string }>(req);
    const share = await this.shares.deleteForUser(shareId, req.userId!);
    if (!share) throw new AppError(404, 'SHARE_NOT_FOUND', 'Share link not found');
    sendSuccess(res, 200, 'Share link deleted', { shareId });
  };

  /**
   * Returns the public snapshot for a share link. The response is an
   * allowlist (title, message role/content, timestamps) and is never cached,
   * so deleting the link, the chat or the account revokes it at once.
   */
  getPublic: RequestHandler = async (req, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const { shareId } = matchedData<{ shareId: string }>(req);
    const share = await this.shares.findByShareId(shareId);
    if (!share) throw new AppError(404, 'SHARE_NOT_FOUND', 'Share link not found');

    const ownerId = share.userId.toString();
    const [owner, chat] = await Promise.all([
      this.users.findById(ownerId),
      this.chats.findByIdForUser(share.chatId.toString(), ownerId),
    ]);
    if (!owner || !chat) {
      // The chat or account is gone, so the link is revoked and cleaned up.
      await this.shares.deleteByShareId(shareId);
      throw new AppError(404, 'SHARE_NOT_FOUND', 'Share link not found');
    }

    sendSuccess(res, 200, 'Shared chat retrieved', {
      sharedChat: {
        title: share.title,
        messages: share.messages.map((message) => ({
          role: message.role,
          content: message.content,
          createdAt: message.createdAt,
        })),
        createdAt: share.createdAt,
        sharedAt: share.updatedAt,
      },
    });
  };
}
