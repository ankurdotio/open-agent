import { projectDAO } from "../DAO/project.dao.js";
import type { ProjectDAO } from "../DAO/project.dao.js";
import type { RequestHandler } from "express";
import { sendSuccess } from "../utils/apiResponse.js";
import { matchedData } from "express-validator";
import { AppError } from "../utils/AppError.js";


export class ProjectController {
    constructor(
        private readonly projects: ProjectDAO = projectDAO
    ) { }

    create: RequestHandler = async (req, res) => {
        const { title, instructions = '' } = matchedData<{
            title: string;
            instructions?: string;
        }>(req);

        const newProject = await this.projects.createProject(
            title,
            instructions,
            req.userId!
        );

        sendSuccess(res, 201, 'Project Created', newProject);
    };

    list: RequestHandler = async (req, res) => {
        const projects = await this.projects.listProjectsByUser(req.userId!);
        sendSuccess(res, 200, 'Projects fetched', projects);
    };

    rename: RequestHandler = async (req, res) => {
        const { projectId, title } = matchedData<{ projectId: string, title: string }>(req);
        const updatedProject = await this.projects.renameProject(projectId, req.userId!, title);
        if (!updatedProject) {
            throw new AppError(404,'PROJECT_NOT_FOUND','Project not found')
        }
        sendSuccess(res, 200, 'Project title updated successfully', updatedProject);
    }

    updateInstructions: RequestHandler = async (req, res) => {
        const { projectId, instructions } = matchedData<{ projectId: string, instructions: string }>(req);
        const updatedProject = await this.projects.updateProjectInstructions(projectId, instructions, req.userId!);
        if (!updatedProject) {
            throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
        }
        sendSuccess(res, 200, 'Project instructions updated successfully', updatedProject);
    };

    delete: RequestHandler = async (req, res) => {
        const { projectId } = matchedData<{ projectId: string }>(req);
        const response = await this.projects.deleteProject(projectId, req.userId!);
        if (!response) {
            throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');

        }
        sendSuccess(res, 200, 'Project deleted', null);
    }
}
