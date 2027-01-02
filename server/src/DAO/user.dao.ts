import { UserModel } from '../models/user.model.js';
import type { CustomInstructions, User } from '../types/user.js';

interface FindOptions {
  includePassword?: boolean;
  includeRefreshToken?: boolean;
  includeGoogleId?: boolean;
}

/** Provides the only database access for user records. */
export class UserDAO {
  /** Finds an account by normalized email and optionally selects private hashes. */
  async findByEmail(email: string, options: FindOptions = {}): Promise<User | null> {
    let query = UserModel.findOne({ email });
    if (options.includePassword) query = query.select('+passwordHash');
    if (options.includeRefreshToken) query = query.select('+refreshTokenHash');
    if (options.includeGoogleId) query = query.select('+googleId');
    return query.exec() as Promise<User | null>;
  }

  /** Finds an account by its database identifier and optionally selects private hashes. */
  async findById(id: string, options: FindOptions = {}): Promise<User | null> {
    let query = UserModel.findById(id);
    if (options.includePassword) query = query.select('+passwordHash');
    if (options.includeRefreshToken) query = query.select('+refreshTokenHash');
    return query.exec() as Promise<User | null>;
  }

  /** Creates an account with the supplied password hash. */
  async create(input: { name: string; email: string; passwordHash: string }): Promise<User> {
    return (await UserModel.create(input)) as User;
  }

  /** Finds an account linked to a verified Google subject. */
  async findByGoogleId(googleId: string): Promise<User | null> {
    return UserModel.findOne({ googleId }).select('+googleId').exec() as Promise<User | null>;
  }

  /** Creates an account authenticated by Google without a local password. */
  async createWithGoogle(input: { name: string; email: string; googleId: string }): Promise<User> {
    return (await UserModel.create(input)) as User;
  }

  /** Links a Google subject to an account only if it has no existing link. */
  async linkGoogleId(email: string, googleId: string): Promise<User | null> {
    return UserModel.findOneAndUpdate(
      { email, googleId: { $exists: false } },
      { $set: { googleId } },
      { new: true },
    )
      .select('+googleId')
      .exec() as Promise<User | null>;
  }

  /** Replaces the persisted refresh-token hash. */
  async updateRefreshToken(id: string, hash: string): Promise<void> {
    await UserModel.updateOne({ _id: id }, { $set: { refreshTokenHash: hash } }).exec();
  }

  /** Reads an account's custom instructions, or empty fields when none are saved. */
  async findInstructions(id: string): Promise<CustomInstructions | null> {
    const user = await UserModel.findById(id).select('instructions').lean().exec();
    if (!user) return null;
    return { about: user.instructions?.about ?? '', style: user.instructions?.style ?? '' };
  }

  /** Replaces an account's custom instructions and returns the saved values. */
  async updateInstructions(id: string, instructions: CustomInstructions): Promise<CustomInstructions | null> {
    const user = await UserModel.findByIdAndUpdate(
      id,
      { $set: { instructions } },
      { new: true, runValidators: true },
    ).select('instructions').lean().exec();
    if (!user) return null;
    return { about: user.instructions?.about ?? '', style: user.instructions?.style ?? '' };
  }

  /** Invalidates an account's persisted refresh token. */
  async clearRefreshToken(id: string): Promise<void> {
    await UserModel.updateOne({ _id: id }, { $set: { refreshTokenHash: null } }).exec();
  }

  /** Updates an account's display name and returns the updated record. */
  async updateName(id: string, name: string): Promise<User | null> {
    return UserModel.findByIdAndUpdate(id, { $set: { name } }, { new: true }).exec() as Promise<User | null>;
  }

  /** Saves a new password hash and invalidates the refresh token. */
  async updatePassword(id: string, passwordHash: string): Promise<void> {
    await UserModel.updateOne({ _id: id }, { $set: { passwordHash, refreshTokenHash: null } }).exec();
  }
}

/** Shared user persistence adapter. */
export const userDAO = new UserDAO();
