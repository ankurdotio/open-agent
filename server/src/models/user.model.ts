import { Schema, model } from 'mongoose';
import type { InferSchemaType } from 'mongoose';

interface UserFields {
  name: string;
  email: string;
  passwordHash?: string;
  refreshTokenHash: string | null;
  googleId?: string;
  instructions?: { about: string; style: string };
  deletingAt?: Date;
  writeFenceVersion: number;
  activeWriteReservations: Array<{
    id: string;
    expiresAt: Date;
  }>;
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
    deletingAt: { type: Date, default: undefined },
    writeFenceVersion: { type: Number, default: 0, select: false },
    activeWriteReservations: {
      type: [
        {
          id: { type: String, required: true },
          expiresAt: { type: Date, required: true },
        },
      ],
      default: [],
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, record) => {
        const {
          _id,
          __v,
          passwordHash,
          refreshTokenHash,
          googleId,
          deletingAt,
          writeFenceVersion,
          activeWriteReservations,
          ...publicRecord
        } = record;
        void __v;
        void passwordHash;
        void refreshTokenHash;
        void googleId;
        void deletingAt;
        void writeFenceVersion;
        void activeWriteReservations;
        return { ...publicRecord, id: _id.toString() };
      },
    },
  },
);

/** Mongoose model for accounts and hashed authentication secrets. */
export const UserModel = model('User', userSchema);

export type UserRecord = InferSchemaType<typeof userSchema>;
