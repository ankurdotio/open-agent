import { Schema, model } from "mongoose";
import type { InferSchemaType, Types } from "mongoose";

interface Memory {
    userId : Types.ObjectId,
    content : string,
    createdAt?: Date
}

const memorySchema = new Schema<Memory>({
    userId : {
        type : Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    content : {
        type: String,
        required: true,
        trim: true,
        maxlength: 200,
        minlength: 1
    }
},{
    timestamps: true
})

memorySchema.index({userId : 1, createdAt : -1});
memorySchema.index({ userId: 1, content: 1 }, { unique: true });


export const MemoryModel = model('Memory',memorySchema);
export type MemoryRecord = InferSchemaType<typeof memorySchema>;
