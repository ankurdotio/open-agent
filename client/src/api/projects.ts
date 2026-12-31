
import { request } from './client.ts';

export type Project = {
    id: string;
    data: {
        title: string;
        instructions: string;
        userId: string;
        createdAt: string;
        updatedAt: string;
    };
};

export async function listProjects(): Promise<Project[]> {
    return request<Project[]>('/projects');
}

export async function createProject(
    title: string,
    instructions = '',
): Promise<Project> {
    return request<Project>('/projects', {
        method: 'POST',
        body: JSON.stringify({ title, instructions }),
    });
}

export async function renameProject(
    projectId: string,
    title: string,
): Promise<Project> {
    return request<Project>(`/projects/${projectId}/rename`, {
        method: 'PATCH',
        body: JSON.stringify({ title }),
    });
}

export async function updateProjectInstructions(
    projectId: string,
    instructions: string,
): Promise<Project> {
    return request<Project>(`/projects/${projectId}/instructions`, {
        method: 'PATCH',
        body: JSON.stringify({ instructions }),
    });
}

export async function deleteProject(projectId: string): Promise<null> {
    return request<null>(`/projects/${projectId}`, {
        method: 'DELETE',
    });
}
