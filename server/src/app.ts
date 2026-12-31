
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { buildAgent } from './agent/agent.js';
import { buildFollowUpAgent } from './agent/followUpAgent.js';
import { DEFAULT_RESPONSE_STYLE, type ResponseStyle } from './agent/responseStyles.js';
import { buildSummaryAgent } from './agent/summaryAgent.js';
import { buildTitleAgent } from './agent/titleAgent.js';
import { buildTranslationAgent } from './agent/translateAgent.js';
import { config } from './config/env.js';
import { authController as defaultAuthController } from './controller/auth.controller.js';
import { ChatController } from './controller/chat.controller.js';
import type { AuthController } from './controller/auth.controller.js';
import { ProjectController } from './controller/project.controller.js';
import { ToolController } from './controller/tool.controller.js';
import { UsageController } from './controller/usage.controller.js';
import {
  AUTH_RATE_LIMIT,
  GENERATION_RATE_LIMIT,
  createApiRateLimit,
} from './middleware/apiRateLimit.middleware.js';
import type { RateLimitStore } from './middleware/apiRateLimit.middleware.js';
import { errorMiddleware } from './middleware/error.middleware.js';
import { notFoundMiddleware } from './middleware/notFound.middleware.js';
import { createRequestId } from './middleware/requestId.middleware.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createChatRouter } from './routes/chat.routes.js';
import { createProjectRouter } from './routes/project.routes.js';
import { createToolRouter } from './routes/tool.routes.js';
import { createUsageRouter } from './routes/usage.routes.js';
import { sendError, sendSuccess } from './utils/apiResponse.js';
import { tools } from './agent/toolRegistry.js';

/** Builds a value on first use, so the server starts before any LLM is needed. */
function lazy<T>(create: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= create());
}

/** Builds the Express application without opening a database connection or listening. */
export function createApp(deps: {
  buildAgent?: typeof buildAgent;
  buildTitleAgent?: typeof buildTitleAgent;
  buildSummaryAgent?: typeof buildSummaryAgent;
  buildFollowUpAgent?: typeof buildFollowUpAgent;
  buildTranslationAgent?: typeof buildTranslationAgent;
  authController?: AuthController;
  rateLimitStore?: RateLimitStore;
  trustedProxies?: false | number | string[];
} = {}) {
  const app = express();

  // Only explicitly configured proxies are trusted.
  app.set('trust proxy', deps.trustedProxies ?? config.trustedProxies);

  const buildReplyAgent = deps.buildAgent ?? buildAgent;
  const defaultAgent = lazy(() => buildReplyAgent());

  // Custom settings get their own agent for that reply.
  const getAgent = (
    disabledTools: readonly string[],
    style: ResponseStyle = DEFAULT_RESPONSE_STYLE,
    projectInstructions?: string,
    extraPrompt?: string,
  ) => {
    if (
      disabledTools.length ||
      style !== DEFAULT_RESPONSE_STYLE ||
      extraPrompt || projectInstructions?.trim()
    ) {
      return buildReplyAgent(undefined, disabledTools, style, projectInstructions, extraPrompt);
    }

    return defaultAgent();
  };

  const getTitleAgent = lazy(() => (deps.buildTitleAgent ?? buildTitleAgent)());
  const getSummaryAgent = lazy(() => (deps.buildSummaryAgent ?? buildSummaryAgent)());
  const getFollowUpAgent = lazy(() => (deps.buildFollowUpAgent ?? buildFollowUpAgent)());
  const getTranslationAgent = lazy(() => (deps.buildTranslationAgent ?? buildTranslationAgent)());
  app.use(createRequestId({ logRequests: config.nodeEnv !== 'test' }));
  app.use(helmet());

  // Health checks are deliberately excluded from API rate limiting.
  app.get('/api/health', (_req, res) => {
    if (mongoose.connection.readyState !== mongoose.STATES.connected) {
      return sendError(res, 503, 'DATABASE_UNAVAILABLE', 'Service is temporarily unavailable');
    }

    return sendSuccess(res, 200, 'Service is healthy', { status: 'ok' });
  });

  // Apply rate limiting before parsing request bodies or mounting API routers.
  if (deps.rateLimitStore) {
    const store = deps.rateLimitStore;

    app.use(
      '/api/conversation',
      createApiRateLimit({
        store,
        limit: GENERATION_RATE_LIMIT,
        keyPrefix: 'generation',
        methods: ['POST'],
      }),
    );

    app.use(
      '/api/auth',
      createApiRateLimit({
        store,
        limit: AUTH_RATE_LIMIT,
        keyPrefix: 'auth',
        methods: ['POST'],
      }),
    );

    app.use('/api', createApiRateLimit({ store }));
  }

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/api/auth', createAuthRouter(deps.authController ?? defaultAuthController));
  app.use('/api/conversation', createChatRouter(new ChatController(getAgent, getTitleAgent, getSummaryAgent, undefined, undefined, undefined, getFollowUpAgent, getTranslationAgent)));
  app.use('/api/tools', createToolRouter(new ToolController(tools)));
  app.use('/api/usage', createUsageRouter(new UsageController()));
  app.use('/api/projects', createProjectRouter(new ProjectController()));

  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  return app;
}
