import { model, Schema } from "mongoose";
import type { InferSchemaType } from 'mongoose';

const projectSchema = new Schema({
    title: {
        type: String,
        required: true,
        trim: true
    },
    instructions: {
        type: String,
        default:'',
        maxLength: 4000,
    },
    userId: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    assignmentRevision: {
        type: Number,
        default: 0,
        select: false,
    },
}, {
    timestamps: true,
    toJSON: {
        transform: (_doc, record) => {
            const { __v, _id, assignmentRevision: _assignmentRevision, ...data } = record;
            void __v;
            void _assignmentRevision;
            return { data, id: _id.toString() };
        }
    },
})

export const ProjectModel = model('Project', projectSchema);
export type ProjectRecord = InferSchemaType<typeof projectSchema>;
