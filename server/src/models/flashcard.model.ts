import { Schema, model } from 'mongoose';
import type { InferSchemaType, Types } from 'mongoose';

export const MAX_FLASHCARDS_PER_USER = 1_000;

export interface FlashcardContent {
  front: string;
  back: string;
}

interface FlashcardFields extends FlashcardContent {
  userId: Types.ObjectId;
  reviewCount: number;
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  dueAt: Date;
  lastReviewedAt?: Date;
  version: number;
}

const flashcardSchema = new Schema<FlashcardFields>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    front: { type: String, required: true, trim: true, minlength: 1, maxlength: 300 },
    back: { type: String, required: true, trim: true, minlength: 1, maxlength: 1_000 },
    reviewCount: { type: Number, required: true, default: 0, min: 0 },
    repetitions: { type: Number, required: true, default: 0, min: 0 },
    intervalDays: { type: Number, required: true, default: 0, min: 0 },
    easeFactor: { type: Number, required: true, default: 2.5, min: 1.3 },
    dueAt: { type: Date, required: true },
    lastReviewedAt: { type: Date },
    version: { type: Number, required: true, default: 0, min: 0 },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, record) => {
        const { _id, __v, userId, ...data } = record;
        void __v;
        void userId;
        return { ...data, id: _id.toString() };
      },
    },
  },
);

flashcardSchema.index({ userId: 1, dueAt: 1, _id: 1 });
flashcardSchema.index({ userId: 1, createdAt: -1, _id: -1 });

interface FlashcardQuotaFields {
  userId: Types.ObjectId;
  count: number;
}

const flashcardQuotaSchema = new Schema<FlashcardQuotaFields>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  count: { type: Number, required: true, default: 0, min: 0 },
});

flashcardQuotaSchema.index({ userId: 1 }, { unique: true });

/** Mongoose model for a single user's flashcard. */
export const FlashcardModel = model('Flashcard', flashcardSchema);
export type FlashcardRecord = InferSchemaType<typeof flashcardSchema>;

/** Per-user card count transactionally maintained with card creation and deletion. */
export const FlashcardQuotaModel = model('FlashcardQuota', flashcardQuotaSchema);
