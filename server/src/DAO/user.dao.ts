import { randomUUID } from 'node:crypto';
import mongoose, { type ClientSession } from 'mongoose';
import { UserModel } from '../models/user.model.js';
import type { CustomInstructions, User } from '../types/user.js';
import { AppError } from '../utils/AppError.js';

interface FindOptions {
  includePassword?: boolean;
  includeRefreshToken?: boolean;
  includeGoogleId?: boolean;
}
const WRITE_RESERVATION_TTL_MS = 2 * 60 * 1000;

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
    if (options.includeGoogleId) query = query.select('+googleId');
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
  async updateRefreshToken(id: string, hash: string): Promise<boolean> {
    const result = await UserModel.updateOne(
      { _id: id, deletingAt: { $exists: false } },
      { $set: { refreshTokenHash: hash } },
      { strict: false },
    ).exec();
    return result.matchedCount > 0;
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

  /** Reads only what is needed to decide whether an account may authenticate. */
  async findAuthState(id: string): Promise<{ deletingAt?: Date } | null> {
    return UserModel.findById(id).select('deletingAt').lean<{ deletingAt?: Date }>().exec();
  }

  /** Reserves an active account write so deletion cannot race a request already in progress. */
  async beginWrite(id: string): Promise<string | null> {
    const now = new Date();
    const reservationId = randomUUID();
    const expiresAt = new Date(now.getTime() + WRITE_RESERVATION_TTL_MS);

    const result = await UserModel.updateOne(
      { _id: id, deletingAt: { $exists: false } },
      [
        {
          $set: {
            activeWriteReservations: {
              $concatArrays: [
                {
                  $filter: {
                    input: { $ifNull: ['$activeWriteReservations', []] },
                    as: 'reservation',
                    cond: { $gt: ['$$reservation.expiresAt', now] },
                  },
                },
                [{ id: reservationId, expiresAt }],
              ],
            },
          },
        },
      ],
      { strict: false },
    ).exec();

    return result.matchedCount > 0 ? reservationId : null;
  }

  /** Renews an individual active write reservation. */
  async renewWrite(id: string, reservationId: string): Promise<boolean> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + WRITE_RESERVATION_TTL_MS);

    const result = await UserModel.updateOne(
      {
        _id: id,
        deletingAt: { $exists: false },
        activeWriteReservations: {
          $elemMatch: {
            id: reservationId,
            expiresAt: { $gt: now },
          },
        },
      },
      [
        {
          $set: {
            activeWriteReservations: {
              $map: {
                input: '$activeWriteReservations',
                as: 'reservation',
                in: {
                  $cond: [
                    { $eq: ['$$reservation.id', reservationId] },
                    { $mergeObjects: ['$$reservation', { expiresAt }] },
                    '$$reservation',
                  ],
                },
              },
            },
          },
        },
      ],
      { strict: false },
    ).exec();
    return result.matchedCount > 0;
  }

  /** Runs a related-data write in a transaction fenced by the account record. */
  async withWriteFence<T>(
    id: string,
    reservationId: string,
    operation: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    const session = await mongoose.startSession();
    let result!: T;

    try {
      await session.withTransaction(async () => {
        const now = new Date();
        const fence = await UserModel.updateOne(
          {
            _id: id,
            deletingAt: { $exists: false },
            activeWriteReservations: {
              $elemMatch: {
                id: reservationId,
                expiresAt: { $gt: now },
              },
            },
          },
          { $inc: { writeFenceVersion: 1 } },
          { session, strict: false },
        ).exec();

        if (!fence.matchedCount) {
          throw new AppError(
            409,
            'WRITE_RESERVATION_LOST',
            'The write reservation was lost. Please retry the request.',
          );
        }

        result = await operation(session);
      });

      return result;
    } finally {
      await session.endSession();
    }
  }

  /** Releases only the reservation belonging to the completed request. */
  async endWrite(id: string, reservationId: string): Promise<void> {
    await UserModel.updateOne(
      { _id: id },
      {
        $pull: {
          activeWriteReservations: { id: reservationId },
        },
      },
      { strict: false },
    ).exec();
  }

  /** Flags an account as deleting only when no active write reservations remain. */
  async markDeleting(id: string): Promise<'marked' | 'already-deleting' | 'busy' | 'missing'> {
    const session = await mongoose.startSession();
    let outcome: 'marked' | 'already-deleting' | 'busy' | 'missing' = 'busy';

    try {
      await session.withTransaction(async () => {
        const now = new Date();
        const result = await UserModel.updateOne(
          {
            _id: id,
            deletingAt: { $exists: false },
            activeWriteReservations: {
              $not: {
                $elemMatch: {
                  expiresAt: { $gt: now },
                },
              },
            },
          },
          {
            $set: {
              deletingAt: now,
              activeWriteReservations: [],
            },
          },
          { strict: false, session },
        ).exec();

        if (result.matchedCount) {
          outcome = 'marked';
          return;
        }

        const state = await UserModel.findById(id)
          .select('deletingAt')
          .session(session)
          .lean<{ deletingAt?: Date }>()
          .exec();

        outcome = !state ? 'missing' : state.deletingAt ? 'already-deleting' : 'busy';
      });

      return outcome;
    } finally {
      await session.endSession();
    }
  }

  /** Removes the account record. Safe to call again on retry. */
  async deleteById(id: string): Promise<void> {
    await UserModel.deleteOne({ _id: id }).exec();
  }
}

/** Shared user persistence adapter. */
export const userDAO = new UserDAO();
