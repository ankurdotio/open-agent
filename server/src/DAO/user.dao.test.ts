import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { userDAO } from './user.dao.js';
import { ChatModel } from '../models/chat.model.js';
import { UserModel } from '../models/user.model.js';

let mongo: MongoMemoryReplSet;

describe('UserDAO write reservations', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri());
  }, 240_000);

  beforeEach(async () => {
    await UserModel.deleteMany({});
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo.stop();
  });

  it('creates unique reservations for concurrent writes', async () => {
    const user = await UserModel.create({
      name: 'Test User',
      email: 'reservation@example.com',
    });

    const first = await userDAO.beginWrite(user.id);
    const second = await userDAO.beginWrite(user.id);

    expect(first).toEqual(expect.any(String));
    expect(second).toEqual(expect.any(String));
    expect(first).not.toBe(second);

    const updatedUser = await UserModel.findById(user.id).lean();

    expect(updatedUser?.activeWriteReservations).toHaveLength(2);
  });

  it('allows account deletion when write reservations have expired', async () => {
    const user = await UserModel.create({
      name: 'Test User',
      email: 'expired@example.com',
    });

    await UserModel.updateOne(
      { _id: user.id },
      {
        $set: {
          activeWriteReservations: [
            {
              id: 'stale-reservation',
              expiresAt: new Date(Date.now() - 60_000),
            },
          ],
        },
      },
    );

    const result = await userDAO.markDeleting(user.id);

    expect(result).toBe('marked');

    const updatedUser = await UserModel.findById(user.id).lean();

    expect(updatedUser?.activeWriteReservations).toHaveLength(0);
    expect(updatedUser?.deletingAt).toBeDefined();
  });

  it('blocks account deletion while a write reservation is active', async () => {
    const user = await UserModel.create({
      name: 'Test User',
      email: 'active@example.com',
    });

    await userDAO.beginWrite(user.id);

    const result = await userDAO.markDeleting(user.id);

    expect(result).toBe('busy');

    const updatedUser = await UserModel.findById(user.id).lean();

    expect(updatedUser?.deletingAt).toBeUndefined();
    expect(updatedUser?.activeWriteReservations).toHaveLength(1);
  });

  it('releases only the reservation belonging to the completed request', async () => {
    const user = await UserModel.create({
      name: 'Test User',
      email: 'release@example.com',
    });

    const first = await userDAO.beginWrite(user.id);
    const second = await userDAO.beginWrite(user.id);

    await userDAO.endWrite(user.id, first!);

    const updatedUser = await UserModel.findById(user.id).lean();

    expect(updatedUser?.activeWriteReservations).toHaveLength(1);
    expect(updatedUser?.activeWriteReservations[0].id).toBe(second);
  });

  it('renews an active write reservation', async () => {
    const user = await UserModel.create({
      name: 'Test User',
      email: 'renew@example.com',
    });

    const reservationId = await userDAO.beginWrite(user.id);

    const before = await UserModel.findById(user.id).lean();
    const oldExpiry = before?.activeWriteReservations[0].expiresAt;

    await userDAO.renewWrite(user.id, reservationId!);

    const after = await UserModel.findById(user.id).lean();
    const newExpiry = after?.activeWriteReservations[0].expiresAt;

    expect(newExpiry?.getTime()).toBeGreaterThan(oldExpiry!.getTime());
  });
  it('returns false when renewing a missing write reservation', async () => {
    const user = await UserModel.create({
      name: 'Test User',
      email: 'missing-renew@example.com',
    });

    const result = await userDAO.renewWrite(user.id, 'missing-reservation-id');

    expect(result).toBe(false);
  });

  it('serializes deletion behind an in-flight fenced write after its lease expires', async () => {
    const user = await UserModel.create({
      name: 'Test User',
      email: 'fenced-write@example.com',
    });
    const reservationId = await userDAO.beginWrite(user.id);
    if (!reservationId) throw new Error('Expected a write reservation');

    await UserModel.updateOne(
      { _id: user.id, 'activeWriteReservations.id': reservationId },
      {
        $set: {
          'activeWriteReservations.$.expiresAt': new Date(Date.now() + 1_000),
        },
      },
    );

    let releaseWrite!: () => void;
    let signalWriteStarted!: () => void;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const writeStarted = new Promise<void>((resolve) => {
      signalWriteStarted = resolve;
    });

    const write = userDAO.withWriteFence(user.id, reservationId, async (session) => {
      await ChatModel.create([{ userId: user.id }], { session });
      signalWriteStarted();
      await writeGate;
      return 'written';
    });

    await writeStarted;
    await new Promise((resolve) => setTimeout(resolve, 1_100));

    let deletionCompleted = false;
    const deletion = userDAO.markDeleting(user.id).then((result) => {
      deletionCompleted = true;
      return result;
    });

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(deletionCompleted).toBe(false);

    releaseWrite();

    await expect(write).resolves.toBe('written');
    await expect(deletion).resolves.toBe('marked');
    expect(await ChatModel.countDocuments({ userId: user.id })).toBe(1);
  });

  it('rejects a fenced write after account deletion has started', async () => {
    const user = await UserModel.create({
      name: 'Test User',
      email: 'deleting-fenced-write@example.com',
    });
    const reservationId = await userDAO.beginWrite(user.id);
    if (!reservationId) throw new Error('Expected a write reservation');

    await UserModel.updateOne(
      { _id: user.id, 'activeWriteReservations.id': reservationId },
      { $set: { 'activeWriteReservations.$.expiresAt': new Date(Date.now() - 1_000) } },
    );

    await expect(userDAO.markDeleting(user.id)).resolves.toBe('marked');
    await expect(userDAO.withWriteFence(user.id, reservationId, async () => 'written')).rejects.toThrow(
      'The write reservation was lost',
    );
  });
});
