import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { buildAgent } from './agent/agent.js';
import { buildTitleAgent } from './agent/titleAgent.js';
import { config } from './config/env.js';
import { authController as defaultAuthController } from './controller/auth.controller.js';
import { ChatController } from './controller/chat.controller.js';
import type { AuthController } from './controller/auth.controller.js';
import { ToolController } from './controller/tool.controller.js';
import { errorMiddleware } from './middleware/error.middleware.js';
import { notFoundMiddleware } from './middleware/notFound.middleware.js';
import { createRequestId } from './middleware/requestId.middleware.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createChatRouter } from './routes/chat.routes.js';
import { createToolRouter } from './routes/tool.routes.js';
import { createMemoryRouter } from './routes/memory.routes.js';
import { MemoryController } from './controller/memory.controller.js';
import type { BuildAgentMemoryOptions } from './agent/agent.js';
import { sendError, sendSuccess } from './utils/apiResponse.js';
import { tools } from './agent/toolRegistry.js';

/** Builds the Express application without opening a database connection or listening. */
export function createApp(deps: {
  buildAgent?: typeof buildAgent;
  buildTitleAgent?: typeof buildTitleAgent;
  authController?: AuthController;
} = {}) {
  const app = express();
  const buildReplyAgent = deps.buildAgent ?? buildAgent;
  const agents = new Map<string, ReturnType<typeof buildAgent>>();
  const getAgent = (disabledTools: readonly string[], memoryOptions?: BuildAgentMemoryOptions) => {
    const key = JSON.stringify([
      memoryOptions?.context?.userId,
      disabledTools,
      memoryOptions?.context?.memoryEnabled,
      memoryOptions?.context?.explicitlyRequested,
      memoryOptions?.savedMemories,
    ]);
    let agent = agents.get(key);
    if (!agent) {
      agent = buildReplyAgent(undefined, disabledTools, memoryOptions);
      agents.set(key, agent);
    }
    return agent;
  };
  const getTitleAgent = () => (deps.buildTitleAgent ?? buildTitleAgent)();
  app.use(createRequestId({ logRequests: config.nodeEnv !== 'test' }));
  app.use(helmet());
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use('/api/auth', createAuthRouter(deps.authController ?? defaultAuthController));
  app.use('/api/conversation', createChatRouter(new ChatController(getAgent, getTitleAgent)));
  app.use('/api/tools', createToolRouter(new ToolController(tools)));
  app.use('/api/memories', createMemoryRouter(new MemoryController()));
  app.get('/api/health', (_req, res) => {
    if (mongoose.connection.readyState !== mongoose.STATES.connected) {
      return sendError(res, 503, 'DATABASE_UNAVAILABLE', 'Service is temporarily unavailable');
    }
    return sendSuccess(res, 200, 'Service is healthy', { status: 'ok' });
  });
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);
  return app;
}
