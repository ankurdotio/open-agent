import { createAgent, toolCallLimitMiddleware } from 'langchain';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { llmService } from '../services/llm.service.js';
import { tools } from './toolRegistry.js';

/** Maximum tool calls the assistant may make while answering one reply. */
export const MAX_TOOL_CALLS_PER_REPLY = 6;

/** Builds the tool-using assistant, optionally with a test or alternate model. */
export function buildAgent(model?: BaseChatModel) {
  return createAgent({
    model: model ?? llmService.getChatModel(),
    tools,
    systemPrompt: 'Use a tool whenever it can provide a more accurate answer than guessing.',
    middleware: [
      toolCallLimitMiddleware({
        runLimit: MAX_TOOL_CALLS_PER_REPLY,
        exitBehavior: 'continue',
      }),
    ],
  });
}
