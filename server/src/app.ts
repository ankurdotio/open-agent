import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { buildAgent } from './agent/agent.js';
import { buildFollowUpAgent } from './agent/followUpAgent.js';
import { buildFlashcardAgent } from './agent/flashcardAgent.js';
import { DEFAULT_RESPONSE_STYLE, type ResponseStyle } from './agent/responseStyles.js';
import { buildSummaryAgent } from './agent/summaryAgent.js';
import { buildTitleAgent } from './agent/titleAgent.js';
import { buildTranslationAgent } from './agent/translateAgent.js';
import { config } from './config/env.js';
import { authController as defaultAuthController } from './controller/auth.controller.js';
import { ChatController } from './controller/chat.controller.js';
import { FlashcardController } from './controller/flashcard.controller.js';
import { ImportController } from './controller/import.controller.js';
import type { AuthController } from './controller/auth.controller.js';
import { PromptController } from './controller/prompt.controller.js';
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
import { createFlashcardRouter } from './routes/flashcard.routes.js';
import { createImportRouter } from './routes/import.routes.js';
import { createPromptRouter } from './routes/prompt.routes.js';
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
  buildFlashcardAgent?: typeof buildFlashcardAgent;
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
  const defaultAgent = lazy(() => buildReplyAgent());
  // Chats with custom settings or users with saved preferences get an agent built for this request,
  // so settings and prompts never leak across chats or users.
  const getAgent = (disabledTools: readonly string[], style: ResponseStyle, extraPrompt = '') =>
    disabledTools.length || style !== DEFAULT_RESPONSE_STYLE || extraPrompt
      ? buildReplyAgent(undefined, disabledTools, style, extraPrompt)
      : defaultAgent();
  const getTitleAgent = lazy(() => (deps.buildTitleAgent ?? buildTitleAgent)());
  const getSummaryAgent = lazy(() => (deps.buildSummaryAgent ?? buildSummaryAgent)());
  const getFollowUpAgent = lazy(() => (deps.buildFollowUpAgent ?? buildFollowUpAgent)());
  const getFlashcardAgent = lazy(() => (deps.buildFlashcardAgent ?? buildFlashcardAgent)());
  const getTranslationAgent = lazy(() => (deps.buildTranslationAgent ?? buildTranslationAgent)());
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
    app.use('/api/flashcards/generate', createApiRateLimit({ store, limit: GENERATION_RATE_LIMIT, keyPrefix: 'flashcards', methods: ['POST'] }));
    app.use('/api/auth', createApiRateLimit({ store, limit: AUTH_RATE_LIMIT, keyPrefix: 'auth', methods: ['POST'] }));
    app.use('/api', createApiRateLimit({ store }));
  }
  app.use('/api/import', createImportRouter(new ImportController()));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use('/api/auth', createAuthRouter(deps.authController ?? defaultAuthController));
  app.use('/api/conversation', createChatRouter(new ChatController(getAgent, getTitleAgent, getSummaryAgent, undefined, undefined, undefined, getFollowUpAgent, getTranslationAgent)));
  app.use('/api/prompts', createPromptRouter(new PromptController()));
  app.use('/api/tools', createToolRouter(new ToolController(tools)));
  app.use('/api/usage', createUsageRouter(new UsageController()));
  app.use('/api/flashcards', createFlashcardRouter(new FlashcardController(getFlashcardAgent)));
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);
  return app;
}
