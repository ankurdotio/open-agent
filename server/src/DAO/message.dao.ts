import { MessageModel, type MessageRating, type WebSource, type TokenUsage, type ToolStep } from '../models/message.model.js';
import { Types } from 'mongoose';
import type { TranslationLanguage } from '../agent/translateAgent.js';

/**
 * The last message a summary covers. Messages are ordered by creation time, then `_id` as a
 * deterministic tie-breaker for same-millisecond timestamps (note: ObjectId order is not a
 * global insertion sequence across replicas).
 */
export interface MessageCheckpoint {
  id: string;
  createdAt: Date;
}

/** Matches a chat's messages that come after the checkpoint (or all of them without one). */
export function messagesAfter(chatId: string, checkpoint?: MessageCheckpoint) {
  if (!checkpoint) return { chatId };
  return {
    chatId,
    $or: [
      { createdAt: { $gt: checkpoint.createdAt } },
      { createdAt: checkpoint.createdAt, _id: { $gt: checkpoint.id } },
    ],
  };
}

export type ImportedMessageInput = {
  role: 'user' | 'assistant';
  content: string;
  createdAt: Date | null;
};
// describes one day's statistics.
export interface DailyUsageSummary {
  date: string;
  messagesSent: number;
  answers: number;
  inputTokens: number;
  outputTokens: number;
}

// describes one tool and how many answers used it.
export interface TopUsageTool {
  name: string;
  count: number;
}

// describes the complete API result.
export interface UsageSummary {
  messagesSent: number;
  answers: number;
  inputTokens: number;
  outputTokens: number;
  hasEstimatedTokens: boolean;
  daily: DailyUsageSummary[];
  topTools: TopUsageTool[];
}

/** Provides persistence for a chat's messages. */
export class MessageDAO {
  /** Creates a user or assistant message. */
  async create(input: {
    chatId: string;
    userId: string;
    role: 'user' | 'assistant';
    content: string;
    toolsUsed?: string[];
    toolSteps?: ToolStep[];
    usage?: TokenUsage;
    sources?: WebSource[];
    webSearch?: boolean;
  }) {
    return MessageModel.create(input);
  }

  /** Inserts imported messages in their original chronological traversal order. */
  async createImported(chatId: string, userId: string, messages: ImportedMessageInput[]) {
    return MessageModel.insertMany(
      messages.map(({ role, content, createdAt }) => ({
        chatId,
        userId,
        role,
        content,
        ...(createdAt ? { createdAt, updatedAt: createdAt } : {}),
      })),
      { ordered: true },
    );
  }

  /** Lists all messages in chronological order. */
  async listByChat(chatId: string) {
    return MessageModel.find({ chatId }).sort({ createdAt: 1, _id: 1 }).exec();
  }

  /** Loads the newest messages after the optional checkpoint, returned in chronological order. */
  async findRecentForChat(chatId: string, limit: number, after?: MessageCheckpoint) {
    const messages = await MessageModel.find(messagesAfter(chatId, after))
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .exec();
    return messages.reverse();
  }

  /** Searches messages and joins their owner-scoped conversations in one aggregation. */
  async searchByUser(userId: string, query: string) {
    return MessageModel.aggregate([
      {
        $match: {
          userId: new Types.ObjectId(userId),
          $text: { $search: query },
        },
      },
      {
        $set: {
          score: { $meta: 'textScore' },
        },
      },
      {
        $sort: { score: -1 },
      },
      {
        $limit: 20,
      },
      {
        $lookup: {
          from: 'chats',
          let: { chatId: '$chatId', messageUserId: '$userId' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [{ $eq: ['$_id', '$$chatId'] }, { $eq: ['$userId', '$$messageUserId'] }],
                },
              },
            },
            {
              $project: { _id: 0, title: 1 },
            },
          ],
          as: 'chat',
        },
      },
      {
        $unwind: '$chat',
      },
      {
        $project: {
          _id: 1,
          chatId: 1,
          content: 1,
          chatTitle: '$chat.title',
        },
      },
    ]).exec();
  }

  /** Counts the messages after the optional checkpoint. */
  async countAfter(chatId: string, after?: MessageCheckpoint) {
    return MessageModel.countDocuments(messagesAfter(chatId, after)).exec();
  }

  /** Lists the oldest messages after the optional checkpoint, in chronological order. */
  async listAfter(chatId: string, after: MessageCheckpoint | undefined, limit: number) {
    return MessageModel.find(messagesAfter(chatId, after)).sort({ createdAt: 1, _id: 1 }).limit(limit).exec();
  }

  /** Deletes all messages belonging to a chat. */
  async deleteByChat(chatId: string): Promise<void> {
    await MessageModel.deleteMany({ chatId }).exec();
  }

  /** Deletes a user's messages in one chat. */
  async deleteByChatForUser(chatId: string, userId: string): Promise<void> {
    await MessageModel.deleteMany({ chatId, userId }).exec();
  }

  /** Finds a message inside a chat. */
  async findByIdForChat(messageId: string, chatId: string) {
    return MessageModel.findOne({ _id: messageId, chatId }).exec();
  }

  /** Finds an assistant message only when it belongs to this user and chat. */
  async findAssistantForUserInChat(messageId: string, chatId: string, userId: string) {
    return MessageModel.findOne({ _id: messageId, chatId, userId, role: 'assistant' }).exec();
  }

  /** Saves a translation once, without replacing a cached result or racing regenerated content. */
  async saveTranslation(input: {
    messageId: string;
    chatId: string;
    userId: string;
    content: string;
    language: TranslationLanguage;
    translation: string;
  }): Promise<string | null> {
    const key = `translations.${input.language}`;
    const updated = await MessageModel.findOneAndUpdate(
      {
        _id: input.messageId,
        chatId: input.chatId,
        userId: input.userId,
        role: 'assistant',
        content: input.content,
        [key]: { $exists: false },
      },
      { $set: { [key]: input.translation } },
      { new: true, runValidators: true },
    ).exec();

    if (updated) return updated.translations?.get(input.language) ?? null;

    const current = await MessageModel.findOne({
      _id: input.messageId,
      chatId: input.chatId,
      userId: input.userId,
      role: 'assistant',
      content: input.content,
    }).exec();
    return current?.translations?.get(input.language) ?? null;
  }

  /** Gets messages up to the selected message in order. */
  async findBatchThroughMessage(
    chatId: string,
    selectedCreatedAt: Date,
    selectedId: string,
    limit: number,
    after?: { createdAt: Date; id: string },
  ) {
    const conditions: Record<string, unknown>[] = [
      {
        $or: [
          { createdAt: { $lt: selectedCreatedAt } },
          { createdAt: selectedCreatedAt, _id: { $lte: selectedId } },
        ],
      },
    ];

    if (after) {
      conditions.push({
        $or: [
          { createdAt: { $gt: after.createdAt } },
          { createdAt: after.createdAt, _id: { $gt: after.id } },
        ],
      });
    }

    return MessageModel.find({ chatId, $and: conditions }).sort({ createdAt: 1, _id: 1 }).limit(limit).exec();
  }

  /**
   * Replaces an assistant message when it belongs to the specified user and chat.
   * The old feedback was about the old answer, so it is cleared too.
   */
  async updateAssistantForRegeneration(input: {
    messageId: string;
    chatId: string;
    userId: string;
    content: string;
    toolsUsed: string[];
    toolSteps: ToolStep[];
    usage?: TokenUsage;
    sources?: WebSource[];
  }) {
    return MessageModel.findOneAndUpdate(
      {
        _id: input.messageId,
        chatId: input.chatId,
        userId: input.userId,
        role: 'assistant',
      },
      {
        $set: {
          content: input.content,
          toolsUsed: input.toolsUsed,
          toolSteps: input.toolSteps,
          rating: null,
          ...(input.usage ? { usage: input.usage } : {}),
          sources: input.sources,
        },
        $unset: {
          translations: 1,
          ratingReason: 1,
          ...(!input.usage ? { usage: 1 } : {}),
        },
      },
      { new: true, runValidators: true },
    ).exec();
  }

  /** Retrieves the earliest user message in a chat. */
  async findFirstUserMessage(chatId: string) {
    return MessageModel.findOne({ chatId, role: 'user' }).sort({ createdAt: 1, _id: 1 }).exec();
  }

  /**
   * Saves the rating on an assistant message in this chat and returns it, or null when no such message exists.
   * Each call replaces the old feedback, so a missing reason removes the saved one.
   */
  async updateRating(chatId: string, messageId: string, rating: MessageRating, reason?: string) {
    const update = rating && reason
      ? { $set: { rating, ratingReason: reason } }
      : { $set: { rating }, $unset: { ratingReason: 1 } };
    return MessageModel.findOneAndUpdate({ _id: messageId, chatId, role: 'assistant' }, update, {
      new: true,
      runValidators: true,
    }).exec();
  }

  /** Lists a bounded batch of a chat's messages for its owner, oldest first. */
  async listBatchByChatForUser(
    chatId: string,
    userId: string,
    limit: number,
    after?: { createdAt: Date; id: string },
  ) {
    const filter = after
      ? {
          chatId,
          userId,
          $or: [
            { createdAt: { $gt: after.createdAt } },
            { createdAt: after.createdAt, _id: { $gt: after.id } },
          ],
        }
      : { chatId, userId };
    return MessageModel.find(filter).sort({ createdAt: 1, _id: 1 }).limit(limit).exec();
  }

  /** Retrieves usage statistics for one user within a date range. */
  async getUsageSummary(
    userId: string,
    startDate: Date,
    endDate: Date,
    timezone: string,
    dates: string[],
  ): Promise<UsageSummary> {
    const [result] = await MessageModel.aggregate([
      {
        $match: {
          userId: new Types.ObjectId(userId),
          createdAt: {
            $gte: startDate,
            $lt: endDate,
          },
        },
      },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                messagesSent: {
                  $sum: { $cond: [{ $eq: ['$role', 'user'] }, 1, 0] },
                },
                answers: {
                  $sum: { $cond: [{ $eq: ['$role', 'assistant'] }, 1, 0] },
                },
                inputTokens: { $sum: { $ifNull: ['$usage.inputTokens', 0] } },
                outputTokens: { $sum: { $ifNull: ['$usage.outputTokens', 0] } },
                hasEstimatedTokens: {
                  $max: {
                    $cond: [
                      {
                        $and: [{ $eq: ['$role', 'assistant'] }, { $eq: ['$usage.isEstimated', true] }],
                      },
                      1,
                      0,
                    ],
                  },
                },
              },
            },
          ],
          daily: [
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: '%Y-%m-%d',
                    date: '$createdAt',
                    timezone,
                  },
                },
                messagesSent: {
                  $sum: { $cond: [{ $eq: ['$role', 'user'] }, 1, 0] },
                },
                answers: {
                  $sum: { $cond: [{ $eq: ['$role', 'assistant'] }, 1, 0] },
                },
                inputTokens: { $sum: { $ifNull: ['$usage.inputTokens', 0] } },
                outputTokens: { $sum: { $ifNull: ['$usage.outputTokens', 0] } },
              },
            },
            { $sort: { _id: 1 } },
          ],
          topTools: [
            { $match: { role: 'assistant' } },
            {
              $project: {
                toolsUsed: {
                  $setUnion: [{ $ifNull: ['$toolsUsed', []] }, []],
                },
              },
            },
            { $unwind: '$toolsUsed' },
            {
              $group: {
                _id: '$toolsUsed',
                count: { $sum: 1 },
              },
            },
            { $sort: { count: -1, _id: 1 } },
            { $limit: 5 },
          ],
        },
      },
    ]).exec();

    const totals = result?.totals[0];

    const dailyByDate = new Map<string, DailyUsageSummary>(
      (result?.daily ?? []).map((day: DailyUsageSummary & { _id: string }) => [
        day._id,
        {
          date: day._id,
          messagesSent: day.messagesSent,
          answers: day.answers,
          inputTokens: day.inputTokens,
          outputTokens: day.outputTokens,
        },
      ]),
    );

    return {
      messagesSent: totals?.messagesSent ?? 0,
      answers: totals?.answers ?? 0,
      inputTokens: totals?.inputTokens ?? 0,
      outputTokens: totals?.outputTokens ?? 0,
      hasEstimatedTokens: Boolean(totals?.hasEstimatedTokens),
      daily: dates.map((date) => {
        const day = dailyByDate.get(date);

        return {
          date,
          messagesSent: day?.messagesSent ?? 0,
          answers: day?.answers ?? 0,
          inputTokens: day?.inputTokens ?? 0,
          outputTokens: day?.outputTokens ?? 0,
        };
      }),
      topTools: (result?.topTools ?? []).map((tool: { _id: string; count: number }) => ({
        name: tool._id,
        count: tool.count,
      })),
    };
  }
}

/** Shared message persistence adapter. */
export const messageDAO = new MessageDAO();
