import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { config } from '../config/env.js';
import { ChatModel } from '../models/chat.model.js';
import { MessageModel } from '../models/message.model.js';
import { UserModel } from '../models/user.model.js';
import { demoChats, withTimestamps } from './seedData.js';

// A reserved, stable ObjectId identifies only accounts created by this script.
const demoUserId = new mongoose.Types.ObjectId('000000000000000000000251');
const demoEmail = 'demo@quietchat.local';
const demoPassword = 'quietchat-demo-251';

export interface SeedSafetySettings {
  nodeEnv: string;
  mongoUri: string;
  forceRemote: boolean;
}

export function assertSafeToSeed(settings: SeedSafetySettings): void {
  if (settings.nodeEnv === 'production') {
    throw new Error('Refusing to seed when NODE_ENV is production.');
  }

  let hostname: string;
  try {
    hostname = new URL(settings.mongoUri).hostname.toLowerCase();
  } catch {
    throw new Error('MONGO_URI must be a valid MongoDB URL.');
  }

  const localHosts = new Set(['localhost', '127.0.0.1', 'mongo']);
  if (!settings.forceRemote && !localHosts.has(hostname)) {
    throw new Error(`Refusing to seed remote MongoDB host "${hostname}". Pass --force-remote to continue.`);
  }
}

export async function seedDemoData(): Promise<void> {
  let user = await UserModel.findOne({ email: demoEmail }).exec();

  if (user && !user._id.equals(demoUserId)) {
    throw new Error('The demo email belongs to an existing account; refusing to overwrite its data.');
  }

  if (!user) {
    user = await UserModel.create({
      _id: demoUserId,
      name: 'QuietChat Demo',
      email: demoEmail,
      passwordHash: await bcrypt.hash(demoPassword, 10),
      refreshTokenHash: null,
    });
  }

  const userId = user._id;

  await MessageModel.deleteMany({ userId }).exec();
  await ChatModel.deleteMany({ userId }).exec();

  const chats = await ChatModel.create(
    demoChats.map((chat) => ({
      userId,
      title: chat.title,
      style: chat.style ?? 'default',
      pinnedAt: null,
      disabledTools: [],
      createdAt: chat.createdAt,
      updatedAt: chat.createdAt,
    })),
    { timestamps: false },
  );

  const messages = demoChats.flatMap((chat, index) =>
    withTimestamps(chat.messages, userId, chat.createdAt, chats[index]._id),
  );
  await MessageModel.create(messages, { timestamps: false });
}

async function main(): Promise<void> {
  const forceRemote = process.argv.includes('--force-remote');

  assertSafeToSeed({
    nodeEnv: process.env.NODE_ENV ?? 'development',
    mongoUri: config.mongoUri,
    forceRemote,
  });

  try {
    await mongoose.connect(config.mongoUri);
    await seedDemoData();
    console.info(`Demo data is ready.\nEmail: ${demoEmail}\nPassword: ${demoPassword}`);
  } finally {
    if (mongoose.connection.readyState !== mongoose.STATES.disconnected) {
      await mongoose.disconnect();
    }
  }
}

if (process.argv[1]?.endsWith('/seed.ts') || process.argv[1]?.endsWith('\\seed.ts')) {
  void main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
