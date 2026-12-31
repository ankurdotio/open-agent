
import { AIMessage, AIMessageChunk, ToolMessage } from '@langchain/core/messages';
import type { buildAgent } from './agent.js';
import { MAX_TOOL_STEPS, summarizeToolInput } from './toolSteps.js';
import type { TokenUsage, ToolStep } from '../models/message.model.js';
import { normalizeSources } from '../tools/sources.js';
import type { Source } from '../tools/sources.js';
import { MEMORY_PROPOSAL_PREFIX } from '../tools/saveMemory.js';

type Agent = ReturnType<typeof buildAgent>;

const SOURCE_HOSTS_BY_TOOL: Record<string, readonly string[]> = {
  get_current_weather: [
    'geocoding-api.open-meteo.com',
    'api.open-meteo.com',
  ],
  npm_package_info: ['registry.npmjs.org'],
  public_holidays: ['calendarific.com'],
};

const ALL_SOURCE_HOSTS = Object.values(SOURCE_HOSTS_BY_TOOL).flat();

export type AgentReplyEvent =
  | { type: 'token'; text: string }
  | { type: 'tool'; id: string; name: string; status: 'started' | 'finished'; input?: string }
  | { type: 'memory-proposal'; content: string }
  | { type: 'done'; text: string; toolsUsed: string[]; toolSteps: ToolStep[]; sources: Source[]; memoryProposal?: string; usage?: TokenUsage };

type ToolCallState = {
  id: string;
  providerId?: string;
  name: string;
  args?: unknown;
  argsText: string;
  started: boolean;
  finished: boolean;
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

/** Extracts valid sources from a tool artifact. */
/** Extracts valid sources from a tool artifact. */
function extractSources(artifact: unknown, toolName: string): Source[] {
  const allowedHosts = SOURCE_HOSTS_BY_TOOL[toolName];

  if (
    !allowedHosts ||
    typeof artifact !== 'object' ||
    artifact === null ||
    !('sources' in artifact) ||
    !Array.isArray(artifact.sources)
  ) {
    return [];
  }

  const sources = artifact.sources.filter(
    (source): source is Source =>
      typeof source === 'object' &&
      source !== null &&
      'title' in source &&
      typeof source.title === 'string' &&
      'url' in source &&
      typeof source.url === 'string',
  );

  return normalizeSources(sources, allowedHosts);
}

/** Streams answer tokens and tool lifecycle events from a LangChain agent. */
export async function* streamAgentReply(
  agent: Agent,
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  signal?: AbortSignal,
  transientText?: string,
): AsyncGenerator<AgentReplyEvent> {
  const options = signal
    ? { streamMode: 'messages' as const, signal }
    : { streamMode: 'messages' as const };

  const stream = await agent.stream({ messages: history }, options);

  const finalParts: string[] = [];
  const toolsUsed: string[] = [];
  const sources: Source[] = [];
  const toolSteps: ToolStep[] = [];
  const calls = new Map<string, ToolCallState>();
  const activeCalls = new Map<string, ToolCallState>();
  const callsByIndex = new Map<number, ToolCallState>();
  let inputTokens = 0;
  let outputTokens = 0;
  let hasAnyUsageMetadata = false;
  let turnHasActivity = false;
  let turnHasUsage = false;
  let allTurnsHaveUsage = true;
  let memoryProposal: string | undefined;

  function createUniqueId(base: string): string {
    if (!calls.has(base)) return base;
    let suffix = 1;
    while (calls.has(`${base}-${suffix}`)) suffix += 1;
    return `${base}-${suffix}`;
  }

  function createFallbackId(name: string, index: number): string {
    return createUniqueId(`${name || 'tool'}-${index}`);
  }

  function ensureCall(
    entry: { id?: string | null; name?: string | null },
    index: number,
    byIndex: Map<number, ToolCallState>,
  ): ToolCallState {
    const entryId = typeof entry.id === 'string' && entry.id ? entry.id : null;
    let call = (entryId ? activeCalls.get(entryId) : undefined) ?? byIndex.get(index);
    if (!call) {
      // Reused provider call ids get a fresh unique id so earlier steps stay distinct.
      const id = entryId ? createUniqueId(entryId) : createFallbackId(entry.name ?? '', index);
      call = {
        id,
        ...(entryId ? { providerId: entryId } : {}),
        name: '',
        argsText: '',
        started: false,
        finished: false,
      };
      calls.set(call.id, call);
      if (entryId) activeCalls.set(entryId, call);
    } else if (entryId && call.providerId !== entryId) {
      // Providers sometimes send the call id on a later chunk than the first partial arguments.
      if (!call.started && !calls.has(entryId) && !activeCalls.has(entryId)) {
        calls.delete(call.id);
        call.id = entryId;
        calls.set(entryId, call);
      }
      call.providerId = entryId;
      if (!activeCalls.has(entryId) || activeCalls.get(entryId) === call) {
        activeCalls.set(entryId, call);
      }
    }
    if (typeof entry.name === 'string' && entry.name && !call.name) call.name = entry.name;
    byIndex.set(index, call);
    return call;
  }

  function findCallForToolMessage(message: ToolMessage): ToolCallState | undefined {
    const byProviderId = message.tool_call_id ? activeCalls.get(message.tool_call_id) : undefined;
    if (byProviderId) return byProviderId;
    const unfinished = [...calls.values()].filter((call) => !call.finished);
    if (message.tool_call_id) {
      const byCallId = unfinished.find((call) => call.id === message.tool_call_id);
      if (byCallId) return byCallId;
    }
    return unfinished.find((call) => Boolean(message.name) && call.name === message.name)
      ?? unfinished.find((call) => !call.name);
  }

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
        const internal = findCallForToolMessage(message);
        if (internal) {
          internal.finished = true;
          if (internal.providerId) activeCalls.delete(internal.providerId);
        }
        callsByIndex.clear();
        continue;
      }

      sources.push(...extractSources(message.artifact, message.name ?? ''));
      let call = findCallForToolMessage(message);
      const name = call?.name || message.name;
      if (!name) continue;
      if (!call) {
        const base = message.tool_call_id || name;
        call = {
          id: createUniqueId(base),
          ...(message.tool_call_id ? { providerId: message.tool_call_id } : {}),
          name,
          argsText: '',
          started: false,
          finished: false,
        };
        calls.set(call.id, call);
        if (message.tool_call_id) activeCalls.set(message.tool_call_id, call);
      } else if (!call.name) {
        call.name = name;
      }

      if (!toolsUsed.includes(name)) toolsUsed.push(name);
      if (!call.started) {
        call.started = true;
        finalParts.length = 0;
        yield { type: 'tool', id: call.id, name, status: 'started' };
      }

      let args = call.args;
      if (args === undefined && call.argsText) {
        try {
          args = JSON.parse(call.argsText) as unknown;
        } catch {
          args = undefined;
        }
      }
      const input = summarizeToolInput(name, args, transientText);
      if (!call.finished) {
        call.finished = true;
        if (call.providerId && activeCalls.get(call.providerId) === call) {
          activeCalls.delete(call.providerId);
        }
        if (toolSteps.length < MAX_TOOL_STEPS) toolSteps.push({ name, input });
      }
      yield { type: 'tool', id: call.id, name, status: 'finished', input };
      callsByIndex.clear();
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

      if (message instanceof AIMessageChunk) {
        for (const [position, part] of (message.tool_call_chunks ?? []).entries()) {
          const index = typeof part.index === 'number' ? part.index : position;
          const call = ensureCall(part, index, callsByIndex);
          if (call.name && call.name !== 'save_memory' && !call.started) {
            call.started = true;
            finalParts.length = 0;
            yield { type: 'tool', id: call.id, name: call.name, status: 'started' };
          }
          if (typeof part.args === 'string') {
            if (part.args) call.argsText += part.args;
          } else if (part.args && typeof part.args === 'object') {
            call.args = part.args;
          }
        }
      } else {
        for (const [position, toolCall] of (message.tool_calls ?? []).entries()) {
          const call = ensureCall(toolCall, position, callsByIndex);
          if (toolCall.args !== undefined) call.args = toolCall.args;
          if (call.name && call.name !== 'save_memory' && !call.started) {
            call.started = true;
            finalParts.length = 0;
            yield { type: 'tool', id: call.id, name: call.name, status: 'started' };
          }
        }
      }

      const callsInMessage = message instanceof AIMessageChunk
        ? (message.tool_call_chunks ?? [])
        : (message.tool_calls ?? []);
      const hasToolCall = callsInMessage.some((call) => Boolean(call.name));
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
    toolSteps,
    ...(memoryProposal ? { memoryProposal } : {}),
    ...(usage ? { usage } : {}),
    sources: normalizeSources(sources, ALL_SOURCE_HOSTS),
  };
}
