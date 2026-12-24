import { Schema } from 'mongoose';
import type { InferSchemaType } from 'mongoose';

/** A memory is embedded in its owner so writes remain atomic on standalone MongoDB. */
export const memorySchema = new Schema(
  {
    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
      minlength: 1,
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export type MemoryRecord = InferSchemaType<typeof memorySchema>;
