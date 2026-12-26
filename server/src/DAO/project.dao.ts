import mongoose from "mongoose";
import { ChatModel } from "../models/chat.model.js";
import { ProjectModel } from "../models/project.model.js";

export class ProjectDAO {

    /**
     * Creates a new project
     */
    async createProject(title: string, instructions: string, userId: string) {
        return ProjectModel.create({ title, instructions, userId });
    }

    /**
     * Lists projects of an user
     */
    async listProjectsByUser(userId: string) {
        return ProjectModel.find({ userId });
    }

    /**
     * Renames a project of a particular user
     */
    async renameProject(projectId: string, userId: string, title: string) {
        return ProjectModel.findOneAndUpdate(
            { _id: projectId, userId },
            { $set: { title } },
            { new: true, runValidators: true }
        ).exec();
    }

    /**
     * Updates project instructions
     */
    async updateProjectInstructions(projectId: string, instructions: string, userId: string) {
        return ProjectModel.findOneAndUpdate(
            { _id: projectId, userId },
            { $set: { instructions } },
            { new: true, runValidators: true }).exec();
    }

    /**
     * Retrieves a project by id
     */

    async findProjectById(projectId: string, userId: string) {
        return ProjectModel.findOne({ _id: projectId, userId }).exec();
    }

    /**
    * Deletes a project and unassigns all conversations belonging to it.
    */
    async deleteProject(projectId: string, userId: string) {
        const session = await mongoose.startSession();

        try {
            const deletedProject = await session.withTransaction(async () => {
                const project = await ProjectModel.findOneAndDelete({
                    _id: projectId,
                    userId,
                }).session(session).exec();

                if (!project) return null;

                await ChatModel.updateMany(
                    { projectId: project._id, userId },
                    { $set: { projectId: null } },
                    { session }
                ).exec();

                return project;
            });

            return deletedProject ?? null;
        } finally {
            await session.endSession();
        }
    }
}

export const projectDAO = new ProjectDAO();