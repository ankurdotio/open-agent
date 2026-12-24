import { AIMessage, AIMessageChunk, ToolMessage } from '@langchain/core/messages';
import type { buildAgent } from './agent.js';
import type { TokenUsage } from '../models/message.model.js';
import { MEMORY_PROPOSAL_PREFIX } from '../tools/saveMemory.js';

type Agent = ReturnType<typeof buildAgent>;
export type AgentReplyEvent =
  | { type: 'token'; text: string }
  | { type: 'tool'; name: string; status: 'started' | 'finished' }
  | { type: 'memory-proposal'; content: string }
  | {
      type: 'done';
      text: string;
      toolsUsed: string[];
      memoryProposal?: string;
      usage?: TokenUsage;
    };

/** Reads the plain text from string or multi-part message content. */
export function extractText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) =>
      typeof part === 'object' && part !== null && 'text' in part && typeof part.text === 'string'
        ? part.text
        : '',
    )
    .join('');
}

/** Estimates token count from text length when provider metadata is unavailable. */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Streams answer tokens and tool lifecycle events from a LangChain agent. */
export async function* streamAgentReply(
  agent: Agent,
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  signal?: AbortSignal,
): AsyncGenerator<AgentReplyEvent> {
  const options = signal ? { streamMode: 'messages' as const, signal } : { streamMode: 'messages' as const };
  const stream = await agent.stream({ messages: history }, options);
  const finalParts: string[] = [];
  const toolsUsed: string[] = [];
  const startedIds = new Set<string>();
  let inputTokens = 0;
  let outputTokens = 0;
  let hasAnyUsageMetadata = false;
  let turnHasActivity = false;
  let turnHasUsage = false;
  let allTurnsHaveUsage = true;
  let memoryProposal: string | undefined;

  for await (const [message] of stream) {
    if (message instanceof ToolMessage) {
      if (turnHasActivity) {
        if (!turnHasUsage) allTurnsHaveUsage = false;
        turnHasActivity = false;
        turnHasUsage = false;
      }
      if (message.name === 'save_memory') {
        const toolResult = String(message.content);
        if (toolResult.startsWith(MEMORY_PROPOSAL_PREFIX)) {
          memoryProposal = toolResult.slice(MEMORY_PROPOSAL_PREFIX.length);
          yield { type: 'memory-proposal', content: memoryProposal };
        }
        continue;
      }
      if (!message.name) continue;
      if (!toolsUsed.includes(message.name)) toolsUsed.push(message.name);
      yield { type: 'tool', name: message.name, status: 'finished' };
      continue;
    }

    if (message instanceof AIMessageChunk || message instanceof AIMessage) {
      turnHasActivity = true;

      if (message.usage_metadata) {
        hasAnyUsageMetadata = true;
        turnHasUsage = true;
        inputTokens += message.usage_metadata.input_tokens ?? 0;
        outputTokens += message.usage_metadata.output_tokens ?? 0;
      }

      const calls = (message instanceof AIMessageChunk ? message.tool_call_chunks : message.tool_calls) ?? [];
      const hasToolCall = calls.some((call) => Boolean(call.name));
      for (const [index, call] of calls.entries()) {
        if (!call.name) continue;
        const id = 'id' in call && call.id ? call.id : `${call.name}-${index}`;
        if (startedIds.has(id)) continue;
        startedIds.add(id);
        finalParts.length = 0;
        if (call.name === 'save_memory') continue;
        yield { type: 'tool', name: call.name, status: 'started' };
      }

      const text = extractText(message.content);
      if (text) {
        if (!hasToolCall) finalParts.push(text);
        yield { type: 'token', text };
      }
    }
  }

  if (turnHasActivity && !turnHasUsage) {
    allTurnsHaveUsage = false;
  }

  const text = finalParts.join('');
  let usage: TokenUsage | undefined;

  if (hasAnyUsageMetadata) {
    // Only report exact totals when every model turn provided usage metadata;
    // omit partial subtotals to avoid misleading the user.
    if (allTurnsHaveUsage) {
      usage = { inputTokens, outputTokens };
    }
  } else {
    usage = {
      inputTokens: estimateTokens(history.map((m) => m.content).join('')),
      outputTokens: estimateTokens(text),
      isEstimated: true,
    };
  }

  yield {
    type: 'done',
    text,
    toolsUsed,
    ...(memoryProposal ? { memoryProposal } : {}),
    ...(usage ? { usage } : {}),
  };
}
