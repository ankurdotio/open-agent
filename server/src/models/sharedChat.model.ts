import { Schema, model } from 'mongoose';
import type { InferSchemaType, Types } from 'mongoose';

/** Share ids are 24 random bytes (192 bits) in base64url, so 32 characters. */
export const SHARE_ID_PATTERN = /^[A-Za-z0-9_-]{32}$/;
/** Largest serialized snapshot (title plus messages) a share link may hold: 1 MiB. */
export const MAX_SHARED_SNAPSHOT_BYTES = 1024 * 1024;

export interface SharedMessage {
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
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    createdAt: { type: Date, required: true },
  },
  { _id: false },
);

const sharedChatSchema = new Schema<SharedChatFields>(
  {
    shareId: { type: String, required: true, match: SHARE_ID_PATTERN },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    chatId: { type: Schema.Types.ObjectId, ref: 'Chat', required: true },
    title: { type: String, required: true, maxlength: 80 },
    messages: { type: [sharedMessageSchema], default: [] },
  },
  { timestamps: true },
);

// The public link is looked up by its unguessable id alone.
sharedChatSchema.index({ shareId: 1 }, { unique: true });
// One link per chat: sharing again updates the same link's snapshot.
sharedChatSchema.index({ userId: 1, chatId: 1 }, { unique: true });

/** Mongoose model for a public read-only snapshot of a chat. */
export const SharedChatModel = model('SharedChat', sharedChatSchema);
export type SharedChatRecord = InferSchemaType<typeof sharedChatSchema>;
