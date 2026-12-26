import { ChatModel } from '../models/chat.model.js';

/** Provides chat persistence scoped to its owner. */
export class ChatDAO {
  /** Creates an untitled chat for its owner. */
  async create(userId: string, disabledTools: readonly string[] = []) {
    return ChatModel.create({ userId, disabledTools: [...disabledTools] });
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
  async updateTitleForUser(chatId: string, userId: string, title: string) {
    return ChatModel.findOneAndUpdate(
      { _id: chatId, userId },
      { $set: { title } },
      { new: true, runValidators: true },
    ).exec();
  }

  /** Updates tool settings only for the conversation's owner. */
  async updateToolsForUser(chatId: string, userId: string, disabledTools: readonly string[]) {
    return ChatModel.findOneAndUpdate(
      { _id: chatId, userId },
      { $set: { disabledTools: [...disabledTools] } },
      { new: true, runValidators: true },
    ).exec();
  }

  /** Updates a chat title only when its current title matches the expected value. */
  async updateTitleIfCurrent(chatId: string, currentTitle: string, newTitle: string) {
    return ChatModel.findOneAndUpdate(
      { _id: chatId, title: currentTitle },
      { $set: { title: newTitle } },
      { new: true, runValidators: true },
    ).exec();
  }

  /** Updates the chat's most-recent activity timestamp. */
  async touch(chatId: string): Promise<void> {
    await ChatModel.updateOne({ _id: chatId }, { $set: { updatedAt: new Date() } }).exec();
  }

  /** Updates archivedAt only when the chat belongs to the supplied user. */
  private async setArchivedAtForUser(chatId: string, userId: string, archivedAt: Date | null) {
    return ChatModel.findOneAndUpdate(
      { _id: chatId, userId },
      { $set: { archivedAt } },
      { new: true, runValidators: true },
    ).exec();
  }

  /** Archives a chat owned by the supplied user. */
  async archiveForUser(chatId: string, userId: string) {
    return this.setArchivedAtForUser(chatId, userId, new Date());
  }

  /** Unarchives a chat owned by the supplied user. */
  async unarchiveForUser(chatId: string, userId: string) {
    return this.setArchivedAtForUser(chatId, userId, null);
  }

  /** Lists a user's active or archived chats newest first, capped at fifty. */
  async listByUserAndArchiveState(userId: string, archived: boolean) {
    const filter = archived
      ? { userId, archivedAt: { $ne: null } }
      : { userId, archivedAt: null };

    return ChatModel.find(filter).sort({ updatedAt: -1 }).limit(50).exec();
  }
}

/** Shared chat persistence adapter. */
export const chatDAO = new ChatDAO();
