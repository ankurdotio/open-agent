import type { ClientSession } from 'mongoose';
import { ChatModel } from '../models/chat.model.js';

/** Provides chat persistence scoped to its owner. */
export class ChatDAO {
  /** Creates an untitled chat for its owner. */
  async create(userId: string, disabledTools: readonly string[] = [], session?: ClientSession) {
    const chat = new ChatModel({ userId, disabledTools: [...disabledTools] });
    return session ? chat.save({ session }) : chat.save();
  }

  /** Lists a user's newest chats first, capped at fifty. */
  async listByUser(userId: string) {
    return ChatModel.find({ userId }).sort({ updatedAt: -1 }).limit(50).exec();
  }

  /** Finds a chat only when it belongs to the supplied user. */
  async findByIdForUser(chatId: string, userId: string) {
    return ChatModel.findOne({ _id: chatId, userId }).exec();
  }

  /** Updates a chat title. */
  async updateTitle(chatId: string, title: string) {
    return ChatModel.findByIdAndUpdate(chatId, { $set: { title } }, { new: true }).exec();
  }

  /** Updates a chat title only when it belongs to the supplied user. */
  async updateTitleForUser(chatId: string, userId: string, title: string, session?: ClientSession) {
    return ChatModel.findOneAndUpdate(
      { _id: chatId, userId },
      { $set: { title } },
      { new: true, runValidators: true, ...(session ? { session } : {}) },
    ).exec();
  }

  /** Updates tool settings only for the conversation's owner. */
  async updateToolsForUser(
    chatId: string,
    userId: string,
    disabledTools: readonly string[],
    session?: ClientSession,
  ) {
    return ChatModel.findOneAndUpdate(
      { _id: chatId, userId },
      { $set: { disabledTools: [...disabledTools] } },
      { new: true, runValidators: true, ...(session ? { session } : {}) },
    ).exec();
  }

  /** Updates a chat title only when its current title matches the expected value. */
  async updateTitleIfCurrent(
    chatId: string,
    currentTitle: string,
    newTitle: string,
    session?: ClientSession,
  ) {
    return ChatModel.findOneAndUpdate(
      { _id: chatId, title: currentTitle },
      { $set: { title: newTitle } },
      { new: true, runValidators: true, ...(session ? { session } : {}) },
    ).exec();
  }

  /** Updates the chat's most-recent activity timestamp. */
  async touch(chatId: string, session?: ClientSession): Promise<void> {
    await ChatModel.updateOne({ _id: chatId }, { $set: { updatedAt: new Date() } })
      .session(session ?? null)
      .exec();
  }
  /** Deletes every chat owned by the user. Safe to call again on retry. */
  async deleteAllByUser(userId: string): Promise<void> {
    await ChatModel.deleteMany({ userId }).exec();
  }
}

/** Shared chat persistence adapter. */
export const chatDAO = new ChatDAO();
