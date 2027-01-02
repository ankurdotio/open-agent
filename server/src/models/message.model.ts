import { Schema, model } from 'mongoose';
import type { InferSchemaType, Types } from 'mongoose';
import type { TranslationLanguage } from '../agent/translateAgent.js';

export interface WebSource {
  title: string;
  url: string;
  snippet?: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  isEstimated?: boolean;
}

export interface ToolStep {
  name: string;
  input: string;
}
/** A user's feedback on an assistant answer; null means not rated. */
export type MessageRating = 'up' | 'down' | null;

interface MessageFields {
  chatId: Types.ObjectId;
  userId: Types.ObjectId;
  role: 'user' | 'assistant';
  content: string;
  toolsUsed: string[];
  toolSteps: ToolStep[];
  translations?: Map<TranslationLanguage, string>;
  createdAt: Date;
  updatedAt: Date;
  usage?: TokenUsage;
  sources?: WebSource[];
  webSearch?: boolean;
  rating: MessageRating;
  ratingReason?: string;
}

const tokenUsageSchema = new Schema<TokenUsage>(
  {
    inputTokens: { type: Number, required: true },
    outputTokens: { type: Number, required: true },
    isEstimated: { type: Boolean, required: false },
  },
  { _id: false },
);

const toolStepSchema = new Schema<ToolStep>(
  {
    name: { type: String, required: true },
    input: { type: String, default: '' },
  },
  { _id: false },
);

const webSourceSchema = new Schema<WebSource>(
  {
    title: { type: String, required: true },
    url: { type: String, required: true },
    snippet: { type: String, required: false },
  },
  { _id: false },
);

const messageSchema = new Schema<MessageFields>(
  {
    chatId: { type: Schema.Types.ObjectId, ref: 'Chat', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    toolsUsed: { type: [String], default: [] },
    toolSteps: { type: [toolStepSchema], default: [] },
    translations: { type: Map, of: String, required: false },
    usage: { type: tokenUsageSchema, required: false },
    sources: { type: [webSourceSchema], required: false },
    webSearch: { type: Boolean, required: false },
    rating: { type: String, enum: ['up', 'down', null], default: null },
    ratingReason: { type: String, maxlength: 500 },
  },
  {
    timestamps: true,
    toJSON: {
      flattenMaps: true,
      transform: (_doc, record) => {
        const { _id, __v, ...data } = record;
        void __v;
        return { ...data, id: _id.toString() };
      },
    },
  },
);

messageSchema.index({ userId: 1, content: 'text' });
messageSchema.index({ chatId: 1, createdAt: 1, _id: 1 });
messageSchema.index({ chatId: 1, userId: 1, createdAt: 1, _id: 1 });
messageSchema.index({ userId: 1, createdAt: 1 });

/** Mongoose model for persisted chat messages. */
export const MessageModel = model('Message', messageSchema);
export type MessageRecord = InferSchemaType<typeof messageSchema>;