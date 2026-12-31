
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from './app.js';
import { ProjectModel } from './models/project.model.js';
import { UserModel } from './models/user.model.js';
import { ChatModel } from './models/chat.model.js';
import { buildAgent } from './agent/agent.js';
import { ScriptedModel } from './test/scriptedModel.js';
import { AIMessage } from 'langchain';
import { buildTitleAgent } from './agent/titleAgent.js';

let mongo: MongoMemoryReplSet;

/** Registers a user and returns their access token. */
async function register(app: ReturnType<typeof createApp>, email: string) {
    const response = await request(app).post('/api/auth/register').send({
        name: 'Student',
        email,
        password: 'valid-pass-123',
    });

    return response.body.data.accessToken as string;
}

/** Creates an app with scripted reply and title agents. */
function scriptedApp() {
    return createApp({
        buildAgent: (_model, disabledTools) =>
            buildAgent(
                new ScriptedModel([new AIMessage('Hello')]),
                disabledTools,
            ),
        buildTitleAgent: () =>
            buildTitleAgent(
                new ScriptedModel([new AIMessage('Project conversation')]),
            ),
    });
}

function conversationIdFrom(stream: string) {
    return /event: conversation\ndata: \{"conversationId":"([a-f0-9]{24})"/.exec(stream)?.[1] ?? '';
}

describe('project API', () => {
    beforeAll(async () => {
        mongo = await MongoMemoryReplSet.create({
            replSet: { count: 1 },
        });
        await mongoose.connect(mongo.getUri());
    });

    afterEach(async () => {
        await Promise.all([
            ProjectModel.deleteMany({}),
            ChatModel.deleteMany({}),
            UserModel.deleteMany({}),
        ]);
    });

    afterAll(async () => {
        await mongoose.disconnect();
        await mongo.stop();
    });

    it('creates a project for the authenticated user', async () => {
        const app = scriptedApp();
        const token = await register(app, 'create-project@example.com');

        const response = await request(app)
            .post('/api/projects')
            .set('Authorization', `Bearer ${token}`)
            .send({
                title: 'Development',
                instructions: 'Use TypeScript and write clean code.',
            });

        expect(response.status).toBe(201);
        expect(response.body.success).toBe(true);
        expect(response.body.data.data.title).toBe('Development');
        expect(response.body.data.data.instructions).toBe(
            'Use TypeScript and write clean code.',
        );

        const user = await UserModel.findOne({ email: 'create-project@example.com' });
        const project = await ProjectModel.findOne({ userId: user?._id });

        expect(project).not.toBeNull();
        expect(project?.title).toBe('Development');
    });

    it('lists only projects belonging to the authenticated user', async () => {
        const app = createApp();

        const firstToken = await register(app, 'list-owner@example.com');
        await register(app, 'list-other@example.com');

        const firstUser = await UserModel.findOne({ email: 'list-owner@example.com' });
        const secondUser = await UserModel.findOne({ email: 'list-other@example.com' });

        await ProjectModel.create([
            {
                title: 'Owner Project',
                instructions: 'Owner instructions.',
                userId: firstUser?._id,
            },
            {
                title: 'Other Project',
                instructions: 'Other instructions.',
                userId: secondUser?._id,
            },
        ]);
        const response = await request(app)
            .get('/api/projects')
            .set('Authorization', `Bearer ${firstToken}`);
        
        expect(response.status).toBe(200);
        expect(response.body.data).toHaveLength(1);
        expect(response.body.data[0].data.title).toBe('Owner Project');
    });

    it('renames an owned project', async () => {
        const app = createApp();
        const token = await register(app, 'rename-project@example.com');
        const user = await UserModel.findOne({ email: 'rename-project@example.com' });

        const project = await ProjectModel.create({
            title: 'Old title',
            instructions: 'Project instructions.',
            userId: user?._id,
        });

        const response = await request(app)
            .patch(`/api/projects/${project._id}/rename`)
            .set('Authorization', `Bearer ${token}`)
            .send({ title: 'New title' });

        expect(response.status).toBe(200);
        expect((await ProjectModel.findById(project._id))?.title).toBe('New title');
    });

    it('updates instructions of an owned project', async () => {
        const app = createApp();
        const token = await register(app, 'instructions-project@example.com');
        const user = await UserModel.findOne({ email: 'instructions-project@example.com' });

        const project = await ProjectModel.create({
            title: 'Development',
            instructions: 'Old instructions.',
            userId: user?._id,
        });

        const response = await request(app)
            .patch(`/api/projects/${project._id}/instructions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ instructions: 'Always use TypeScript.' });

        expect(response.status).toBe(200);
        expect((await ProjectModel.findById(project._id))?.instructions)
            .toBe('Always use TypeScript.');
    });

    it('deletes an owned project', async () => {
        const app = createApp();
        const token = await register(app, 'delete-project@example.com');
        const user = await UserModel.findOne({ email: 'delete-project@example.com' });

        const project = await ProjectModel.create({
            title: 'Temporary project',
            instructions: 'Temporary instructions.',
            userId: user?._id,
        });

        const response = await request(app)
            .delete(`/api/projects/${project._id}`)
            .set('Authorization', `Bearer ${token}`);

        expect(response.status).toBe(200);
        expect(await ProjectModel.findById(project._id)).toBeNull();
    });

    it('does not allow another user to rename a project', async () => {
        const app = createApp();

        await register(app, 'rename-owner@example.com');
        const otherToken = await register(app, 'rename-other@example.com');

        const owner = await UserModel.findOne({ email: 'rename-owner@example.com' });

        const project = await ProjectModel.create({
            title: 'Private project',
            instructions: 'Private instructions.',
            userId: owner?._id,
        });

        await request(app)
            .patch(`/api/projects/${project._id}/rename`)
            .set('Authorization', `Bearer ${otherToken}`)
            .send({ title: 'Hijacked title' });

        expect((await ProjectModel.findById(project._id))?.title)
            .toBe('Private project');
    });

    it('does not allow another user to update project instructions', async () => {
        const app = createApp();

        await register(app, 'update-owner@example.com');
        const otherToken = await register(app, 'update-other@example.com');

        const owner = await UserModel.findOne({ email: 'update-owner@example.com' });

        const project = await ProjectModel.create({
            title: 'Private project',
            instructions: 'Original instructions.',
            userId: owner?._id,
        });

        await request(app)
            .patch(`/api/projects/${project._id}/instructions`)
            .set('Authorization', `Bearer ${otherToken}`)
            .send({ instructions: 'Modified by another user.' });

        expect((await ProjectModel.findById(project._id))?.instructions)
            .toBe('Original instructions.');
    });

    it('does not allow another user to delete a project', async () => {
        const app = createApp();

        await register(app, 'delete-owner@example.com');
        const otherToken = await register(app, 'delete-other@example.com');

        const owner = await UserModel.findOne({ email: 'delete-owner@example.com' });

        const project = await ProjectModel.create({
            title: 'Private project',
            instructions: 'Private instructions.',
            userId: owner?._id,
        });

        await request(app)
            .delete(`/api/projects/${project._id}`)
            .set('Authorization', `Bearer ${otherToken}`);

        expect(await ProjectModel.findById(project._id)).not.toBeNull();
    });

    it('rejects unauthenticated project requests', async () => {
        const app = createApp();

        const response = await request(app).get('/api/projects');

        expect(response.status).toBe(401);
    });

    it('unassigns conversations when their project is deleted', async () => {
        const app = createApp();
        const token = await register(app, 'delete-with-chats@example.com');
        const user = await UserModel.findOne({
            email: 'delete-with-chats@example.com',
        });

        const project = await ProjectModel.create({
            title: 'Development',
            instructions: 'Use TypeScript.',
            userId: user?._id,
        });

        const chat = await ChatModel.create({
            userId: user?._id,
            projectId: project._id,
        });

        const response = await request(app)
            .delete(`/api/projects/${project._id}`)
            .set('Authorization', `Bearer ${token}`);

        const updatedChat = await ChatModel.findById(chat._id);

        expect(response.status).toBe(200);
        expect(await ProjectModel.findById(project._id)).toBeNull();
        expect(updatedChat?.projectId).toBeNull();
    });

    it('paginates project conversations without missing or duplicating chats', async () => {
        const app = createApp();
        const token = await register(app, 'paginate-project@example.com');

        const user = await UserModel.findOne({
            email: 'paginate-project@example.com',
        });

        const project = await ProjectModel.create({
            title: 'Large project',
            instructions: 'Test project chat pagination.',
            userId: user?._id,
        });

        await ChatModel.create(
            Array.from({ length: 25 }, () => ({
                userId: user?._id,
                projectId: project._id,
            })),
        );

        const firstPage = await request(app)
            .get(`/api/conversation/project/${project._id}?page=1&limit=20`)
            .set('Authorization', `Bearer ${token}`);

        const secondPage = await request(app)
            .get(`/api/conversation/project/${project._id}?page=2&limit=20`)
            .set('Authorization', `Bearer ${token}`);

        expect(firstPage.status).toBe(200);
        expect(secondPage.status).toBe(200);

        const firstConversations = firstPage.body.data.conversations;
        const secondConversations = secondPage.body.data.conversations;

        expect(firstConversations).toHaveLength(20);
        expect(secondConversations).toHaveLength(5);

        const firstPagination = firstPage.body.data.pagination;
        const secondPagination = secondPage.body.data.pagination;

        expect(firstPagination).toEqual({
            page: 1,
            limit: 20,
            total: 25,
            totalPages: 2,
            hasMore: true,
        });

        expect(secondPagination).toEqual({
            page: 2,
            limit: 20,
            total: 25,
            totalPages: 2,
            hasMore: false,
        });

        const firstIds = firstConversations.map((chat: { id: string }) => chat.id);
        const secondIds = secondConversations.map((chat: { id: string }) => chat.id);

        expect(new Set(firstIds).size).toBe(20);
        expect(new Set(secondIds).size).toBe(5);

        expect(firstIds.filter((id: string) => secondIds.includes(id))).toHaveLength(0);

        expect(new Set([...firstIds, ...secondIds]).size).toBe(25);
    });

    it('applies updated project instructions to the very next message in an existing conversation', async () => {
        const receivedInstructions: string[] = [];

        const app = createApp({
            buildAgent: (_model, disabledTools = [], style, projectInstructions) => {
                receivedInstructions.push(projectInstructions ?? '');

                return buildAgent(
                    new ScriptedModel([new AIMessage('Understood.')]),
                    disabledTools,
                    style,
                    projectInstructions,
                );
            },
            buildTitleAgent: () => buildTitleAgent(new ScriptedModel([])),
        });

        const token = await register(app, 'test-user@example.com');
        const user = await UserModel.findOne({ email: 'test-user@example.com' });

        const project = await ProjectModel.create({
            title: 'Development',
            instructions: 'Use TypeScript.',
            userId: user?._id,
        });

        // Create conversation
        const response = await request(app)
            .post('/api/conversation')
            .set('Authorization', `Bearer ${token}`)
            .send({ content: 'Teach me TypeScript' });

        expect(response.status).toBe(200);
        const conversationId = conversationIdFrom(response.text);

        // Assign conversation to project
        const assignment = await request(app)
            .patch(`/api/conversation/${conversationId}/project`)
            .set('Authorization', `Bearer ${token}`)
            .send({ projectId: project._id.toString() });

        expect(assignment.status).toBe(200);

        // Verify the original project instructions are applied
        const firstProjectMessage = await request(app)
            .post('/api/conversation')
            .set('Authorization', `Bearer ${token}`)
            .send({
                conversationId,
                content: 'Teach me TypeScript',
            });

        expect(firstProjectMessage.status).toBe(200);

        // Update project instructions
        const updatedProject = await request(app)
            .patch(`/api/projects/${project._id}/instructions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ instructions: 'Use Python.' });

        expect(updatedProject.status).toBe(200);

        // Send another message in the SAME conversation
        const secondResponse = await request(app)
            .post('/api/conversation')
            .set('Authorization', `Bearer ${token}`)
            .send({
                conversationId,
                content: 'Write a controller in Python',
            });

        expect(secondResponse.status).toBe(200);

        expect(receivedInstructions).toEqual([
            '',
            'Use TypeScript.',
            'Use Python.',
        ]);
    });

    it('returns 404 when attempting to rename a project that does not belong to the user', async () => {
        const app = createApp();

        await register(app, 'missing-project-owner@example.com');
        const otherToken = await register(app, 'missing-project-other@example.com');

        const owner = await UserModel.findOne({
            email: 'missing-project-owner@example.com',
        });

        const project = await ProjectModel.create({
            title: 'Private project',
            instructions: 'Private instructions.',
            userId: owner?._id,
        });

        const response = await request(app)
            .patch(`/api/projects/${project._id}/rename`)
            .set('Authorization', `Bearer ${otherToken}`)
            .send({ title: 'Updated title' });

        expect(response.status).toBe(404);
        expect(response.body.success).toBe(false);
    });

    it('returns 404 when attempting to update a project that does not belong to the user', async () => {
        const app = createApp();

        await register(app, 'missing-project-owner@example.com');
        const otherToken = await register(app, 'missing-project-other@example.com');

        const owner = await UserModel.findOne({
            email: 'missing-project-owner@example.com',
        });

        const project = await ProjectModel.create({
            title: 'Private project',
            instructions: 'Private instructions.',
            userId: owner?._id,
        });

        const response = await request(app)
            .patch(`/api/projects/${project._id}/instructions`)
            .set('Authorization', `Bearer ${otherToken}`)
            .send({ instructions: 'Updated instructions' });

        expect(response.status).toBe(404);
        expect(response.body.success).toBe(false);
    });

    it('returns 404 when attempting to delete a project that does not belong to the user', async () => {
        const app = createApp();

        await register(app, 'missing-project-owner@example.com');
        const otherToken = await register(app, 'missing-project-other@example.com');

        const owner = await UserModel.findOne({
            email: 'missing-project-owner@example.com',
        });

        const project = await ProjectModel.create({
            title: 'Private project',
            instructions: 'Private instructions.',
            userId: owner?._id,
        });

        const response = await request(app)
            .delete(`/api/projects/${project._id}`)
            .set('Authorization', `Bearer ${otherToken}`)

        expect(response.status).toBe(404);
        expect(response.body.success).toBe(false);
    });

    it('rolls back project deletion when conversation unassignment fails', async () => {
        const app = createApp();
        const token = await register(app, 'rollback-delete@example.com');
        const user = await UserModel.findOne({
            email: 'rollback-delete@example.com',
        });

        const project = await ProjectModel.create({
            title: 'Development',
            instructions: 'Use TypeScript.',
            userId: user?._id,
        });

        const chat = await ChatModel.create({
            userId: user?._id,
            projectId: project._id,
        });

        const updateManySpy = vi.spyOn(ChatModel, 'updateMany')
            .mockImplementationOnce(() => {
                throw new Error('Simulated unassignment failure');
            });

        try {
            const response = await request(app)
                .delete(`/api/projects/${project._id}`)
                .set('Authorization', `Bearer ${token}`);

            expect(response.status).toBe(500);
            expect(await ProjectModel.findById(project._id)).not.toBeNull();

            const unchangedChat = await ChatModel.findById(chat._id);
            expect(unchangedChat?.projectId?.toString())
                .toBe(project._id.toString());
        } finally {
            updateManySpy.mockRestore();
        }
    });

    it('does not leave a chat referencing a project deleted during assignment', async () => {
        const app = createApp();
        const token = await register(app, 'race-test@example.com');
        const user = await UserModel.findOne({
            email: 'race-test@example.com',
        });

        const project = await ProjectModel.create({
            title: 'Concurrent project',
            instructions: 'Test concurrent operations.',
            userId: user?._id,
        });

        const chat = await ChatModel.create({
            userId: user?._id,
        });

        const [deleteResponse, assignResponse] = await Promise.all([
            request(app)
                .delete(`/api/projects/${project._id}`)
                .set('Authorization', `Bearer ${token}`),

            request(app)
                .patch(`/api/conversation/${chat._id}/project`)
                .set('Authorization', `Bearer ${token}`)
                .send({ projectId: project._id.toString() }),
        ]);

        expect(deleteResponse.status).toBe(200);
        expect([200, 404]).toContain(assignResponse.status);

        expect(await ProjectModel.findById(project._id)).toBeNull();

        const finalChat = await ChatModel.findById(chat._id);
        expect(finalChat?.projectId ?? null).toBeNull();
    });

    it('does not create a chat referencing a project deleted concurrently', async () => {
        const app = scriptedApp();
        const token = await register(app, 'create-race@example.com');
        const user = await UserModel.findOne({
            email: 'create-race@example.com',
        });

        const project = await ProjectModel.create({
            title: 'Concurrent project',
            instructions: 'Test initial chat creation.',
            userId: user?._id,
        });

        let signalCreateReachedProjectUpdate!: () => void;
        let releaseCreateProjectUpdate!: () => void;

        const createReachedProjectUpdate = new Promise<void>((resolve) => {
            signalCreateReachedProjectUpdate = resolve;
        });

        const allowCreateProjectUpdate = new Promise<void>((resolve) => {
            releaseCreateProjectUpdate = resolve;
        });

        const projectUpdateSpy = vi.spyOn(ProjectModel, 'findOneAndUpdate');

        projectUpdateSpy.mockImplementationOnce(() => {
            signalCreateReachedProjectUpdate();

            return {
                exec: async () => {
                    await allowCreateProjectUpdate;
                    return null;
                },
            } as ReturnType<typeof ProjectModel.findOneAndUpdate>;
        });

        try {
            // Start creation and wait until it reaches the project update.
            const createRequest = request(app)
                .post('/api/conversation')
                .set('Authorization', `Bearer ${token}`)
                .send({
                    content: 'Start a project conversation',
                    projectId: project._id.toString(),
                });

            const createResponsePromise = createRequest.then((response) => response);

            await createReachedProjectUpdate;

            // Delete the project while creation is paused.
            const deleteResponse = await request(app)
                .delete(`/api/projects/${project._id}`)
                .set('Authorization', `Bearer ${token}`);

            expect(deleteResponse.status).toBe(200);

            // Let the creation operation continue.
            releaseCreateProjectUpdate();

            const createResponse = await createResponsePromise;

            expect(createResponse.status).toBe(404);
            expect(projectUpdateSpy).toHaveBeenCalledOnce();

            expect(await ProjectModel.findById(project._id)).toBeNull();

            const remainingChats = await ChatModel.find({
                userId: user?._id,
                projectId: project._id,
            });

            expect(remainingChats).toHaveLength(0);
        } finally {
            releaseCreateProjectUpdate();
            projectUpdateSpy.mockRestore();
        }
    });
});
