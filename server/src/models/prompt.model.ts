import { Schema, model } from 'mongoose';
import type { InferSchemaType, Types } from 'mongoose';

/** Most saved prompts one user may keep. */
export const MAX_SAVED_PROMPTS = 50;
/** Longest allowed saved prompt text. */
export const MAX_PROMPT_TEXT_LENGTH = 2000;
/** A prompt name is 1-30 lowercase letters, digits, or hyphens. */
export const PROMPT_NAME_PATTERN = /^[a-z0-9-]{1,30}$/;

interface PromptFields {
  userId: Types.ObjectId;
  name: string;
  text: string;
  // Internal seat number from 0 to MAX_SAVED_PROMPTS - 1. The unique
  // { userId, slot } index below is what enforces the per-user limit
  // atomically: there are only 50 seats, so a 51st prompt has nowhere to sit,
  // even when creates arrive at the same moment. Never sent to clients.
  slot: number;
  createdAt: Date;
  updatedAt: Date;
}

const promptSchema = new Schema<PromptFields>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 30,
      match: PROMPT_NAME_PATTERN,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: MAX_PROMPT_TEXT_LENGTH,
    },
    slot: {
      type: Number,
      required: true,
      min: 0,
      max: MAX_SAVED_PROMPTS - 1,
      validate: { validator: Number.isInteger, message: 'slot must be an integer' },
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, record) => {
        const { _id, __v, userId, slot, ...data } = record;
        void __v;
        void userId;
        void slot;
        return { ...data, id: _id.toString() };
      },
    },
  },
);

// One name per user. This index is what makes two simultaneous creates with
// the same name safe: one wins and the other gets a duplicate-key error.
promptSchema.index({ userId: 1, name: 1 }, { unique: true });

// One prompt per seat per user. Together with the slot range above, this caps
// a user at MAX_SAVED_PROMPTS prompts with no count-then-create race.
promptSchema.index(
  { userId: 1, slot: 1 },
  { unique: true, partialFilterExpression: { slot: { $type: 'number' } } },
);

/** Mongoose model for a user's saved slash-command prompt. */
export const PromptModel = model('Prompt', promptSchema);
export type PromptRecord = InferSchemaType<typeof promptSchema>;
