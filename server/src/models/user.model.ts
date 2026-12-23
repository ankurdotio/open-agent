import { Schema, model } from 'mongoose';
import type { InferSchemaType } from 'mongoose';

interface UserFields {
  name: string;
  email: string;
  passwordHash?: string;
  refreshTokenHash: string | null;
  googleId?: string;
  memoryEnabled: boolean;
  memoryCount: number;
}

export const userSchema = new Schema<UserFields>(
  {
    name: { type: String, required: true, minlength: 1, maxlength: 60, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, select: false },
    refreshTokenHash: { type: String, default: null, select: false },
    googleId: { type: String, unique: true, sparse: true, select: false },
    memoryEnabled: { type: Boolean, default: true },
    memoryCount: { type: Number, default: 0, min: 0, select: false },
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
