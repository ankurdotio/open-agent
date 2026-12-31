import { Schema, model } from 'mongoose';
import type { InferSchemaType, Types } from 'mongoose';
import { memorySchema } from './memory.model.js';

interface UserFields {
  name: string;
  email: string;
  passwordHash?: string;
  refreshTokenHash: string | null;
  googleId?: string;
  instructions?: { about: string; style: string };
  memoryEnabled: boolean;
  memoryCount: number;
  memories: Array<{ _id: Types.ObjectId; content: string; createdAt: Date }>;
}

/** Longest allowed text for each custom-instructions field. */
export const MAX_INSTRUCTIONS_LENGTH = 1500;

export const userSchema = new Schema<UserFields>(
  {
    name: { type: String, required: true, minlength: 1, maxlength: 60, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, select: false },
    refreshTokenHash: { type: String, default: null, select: false },
    googleId: { type: String, unique: true, sparse: true, select: false },
    instructions: {
      about: { type: String, default: '', maxlength: MAX_INSTRUCTIONS_LENGTH, trim: true },
      style: { type: String, default: '', maxlength: MAX_INSTRUCTIONS_LENGTH, trim: true },
    },
    memoryEnabled: { type: Boolean, default: true },
    memoryCount: { type: Number, default: 0, min: 0, select: false },
    memories: { type: [memorySchema], default: [], select: false },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, record) => {
        const { _id, __v, passwordHash, refreshTokenHash, googleId, ...publicRecord } = record;
        void __v;
        void passwordHash;
        void refreshTokenHash;
        void googleId;
        return { ...publicRecord, id: _id.toString() };
      },
    },
  },
);

/** Mongoose model for accounts and hashed authentication secrets. */
export const UserModel = model('User', userSchema);

export type UserRecord = InferSchemaType<typeof userSchema>;
