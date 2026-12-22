import { Schema, model } from 'mongoose';
import type { InferSchemaType, Types } from 'mongoose';

interface MessageFields {
  chatId: Types.ObjectId;
  userId: Types.ObjectId;
  role: 'user' | 'assistant';
  content: string;
  toolsUsed: string[];
}

const messageSchema = new Schema<MessageFields>(
  {
    chatId: { type: Schema.Types.ObjectId, ref: 'Chat', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    toolsUsed: { type: [String], default: [] },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, record) => {
        const { _id, __v, ...data } = record;
        void __v;
        return { ...data, id: _id.toString() };
      },
    },
  },
);

messageSchema.index({ chatId: 1, createdAt: 1 });
messageSchema.index({ userId: 1, content: 'text' });

/** Mongoose model for persisted chat messages. */
export const MessageModel = model('Message', messageSchema);
export type MessageRecord = InferSchemaType<typeof messageSchema>;
