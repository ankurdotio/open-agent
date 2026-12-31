import type { InferSchemaType, Types } from 'mongoose';
import type { userSchema } from '../models/user.model.js';

export type User = InferSchemaType<typeof userSchema> & { _id: Types.ObjectId };

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface VerifiedGoogleIdentity {
  googleId: string;
  email: string;
  name?: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  hasPassword: boolean;
}

/** Optional text a user saves to shape every assistant reply. */
export interface CustomInstructions {
  about: string;
  style: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}
