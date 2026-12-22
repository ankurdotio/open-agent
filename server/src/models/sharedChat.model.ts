
import { Schema, model } from 'mongoose';
import type { InferSchemaType, Types } from 'mongoose';

interface SharedMessage {
  role: 'user' | 'assistant';
  content: string;
  createdAt: Date;
}

interface SharedChatFields {
  shareId: string;
  userId: Types.ObjectId;
  chatId: Types.ObjectId;
  title: string;
  messages: SharedMessage[];
  createdAt: Date;
  updatedAt: Date;
}

const sharedMessageSchema = new Schema<SharedMessage>(
  {
    role: {
      type: String,
      enum: ['user', 'assistant'],
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    createdAt: {
      type: Date,
      required: true,
    },
  },
  { _id: false },
);

const sharedChatSchema = new Schema<SharedChatFields>(
  {
    shareId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    chatId: {
      type: Schema.Types.ObjectId,
      ref: 'Chat',
      required: true,
    },
    title: {
      type: String,
      required: true,
      maxlength: 80,
    },
    messages: {
      type: [sharedMessageSchema],
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

sharedChatSchema.index(
  { userId: 1, chatId: 1 },
  { unique: true },
);

export const SharedChatModel = model('SharedChat', sharedChatSchema);

export type SharedChatRecord = InferSchemaType<typeof sharedChatSchema>;
