import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { buildAgent } from './agent/agent.js';
import { buildFollowUpAgent } from './agent/followUpAgent.js';
import { type ResponseStyle } from './agent/responseStyles.js';
import { buildSummaryAgent } from './agent/summaryAgent.js';
import { buildTitleAgent } from './agent/titleAgent.js';
import { buildTranslationAgent } from './agent/translateAgent.js';
import { config } from './config/env.js';
import { authController as defaultAuthController } from './controller/auth.controller.js';
import { ChatController } from './controller/chat.controller.js';
import type { AuthController } from './controller/auth.controller.js';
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
import { createToolRouter } from './routes/tool.routes.js';
import { createUsageRouter } from './routes/usage.routes.js';
import { createMemoryRouter } from './routes/memory.routes.js';
import { MemoryController } from './controller/memory.controller.js';
import type { BuildAgentMemoryOptions } from './agent/agent.js';
import { sendError, sendSuccess } from './utils/apiResponse.js';
import { tools } from './agent/toolRegistry.js';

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
  // Only the explicitly configured proxies are trusted; by default forwarding
  // headers are ignored, so clients cannot spoof their rate-limit identity.
  app.set('trust proxy', deps.trustedProxies ?? config.trustedProxies);
  const buildReplyAgent = deps.buildAgent ?? buildAgent;
  // Agents contain request-scoped user memories and style. Build them per message so no
  // user-specific prompt or memory text is retained in an unbounded cache.
  const getAgent = (
    disabledTools: readonly string[],
    style: ResponseStyle,
    memoryOptions?: BuildAgentMemoryOptions,
  ) => buildReplyAgent(undefined, disabledTools, style, memoryOptions);
  const getTitleAgent = () => (deps.buildTitleAgent ?? buildTitleAgent)();
  const getSummaryAgent = () => (deps.buildSummaryAgent ?? buildSummaryAgent)();
  const getFollowUpAgent = (() => (deps.buildFollowUpAgent ?? buildFollowUpAgent)());
  const getTranslationAgent = (() => (deps.buildTranslationAgent ?? buildTranslationAgent)());
  app.use(createRequestId({ logRequests: config.nodeEnv !== 'test' }));
  app.use(helmet());
  // Registered before the rate limiter, so health checks are never limited.
  app.get('/api/health', (_req, res) => {
    if (mongoose.connection.readyState !== mongoose.STATES.connected) {
      return sendError(res, 503, 'DATABASE_UNAVAILABLE', 'Service is temporarily unavailable');
    }
    return sendSuccess(res, 200, 'Service is healthy', { status: 'ok' });
  });
  // Rate limiting runs before JSON parsing, so oversized or malformed bodies
  // still count against the quota. Costly generation and auth routes have
  // separate, tighter quotas in addition to the general API quota.
  if (deps.rateLimitStore) {
    const store = deps.rateLimitStore;
    app.use('/api/conversation', createApiRateLimit({ store, limit: GENERATION_RATE_LIMIT, keyPrefix: 'generation', methods: ['POST'] }));
    app.use('/api/auth', createApiRateLimit({ store, limit: AUTH_RATE_LIMIT, keyPrefix: 'auth', methods: ['POST'] }));
    app.use('/api', createApiRateLimit({ store }));
  }
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use('/api/auth', createAuthRouter(deps.authController ?? defaultAuthController));
  app.use('/api/conversation', createChatRouter(new ChatController(getAgent, getTitleAgent, getSummaryAgent, undefined, undefined, undefined, getFollowUpAgent, getTranslationAgent)));
  app.use('/api/tools', createToolRouter(new ToolController(tools)));
  app.use('/api/usage', createUsageRouter(new UsageController()));
  app.use('/api/memories', createMemoryRouter(new MemoryController()));
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);
  return app;
}
