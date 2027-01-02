import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { CallbackManagerForLLMRun } from '@langchain/core/callbacks/manager';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessage, AIMessageChunk, HumanMessage, ToolMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import { ChatGenerationChunk } from '@langchain/core/outputs';
import type { ChatResult } from '@langchain/core/outputs';

const E2E_PORT = 3100;
const E2E_MONGO_DIR_PREFIX = 'open-agent-e2e-mongo-';
// Space out reply chunks so browser tests can observe a partial stream before completion.
const STREAM_DELAY_MS = 800;

type E2eModelRole = 'reply' | 'title' | 'followUp' | 'summary' | 'translation';
type E2eTextResponse = { type: 'text'; chunks: string[] };
type E2eToolResponse = {
  type: 'tool';
  toolCall: { id: string; name: 'calculator'; args: { expression: string } };
};
type E2eResponse = E2eTextResponse | E2eToolResponse;

function extractText(message: BaseMessage): string {
  if (typeof message.content === 'string') return message.content;
  if (!Array.isArray(message.content)) return '';
  return message.content
    .map((part) =>
      typeof part === 'object' && part !== null && 'text' in part && typeof part.text === 'string'
        ? part.text
        : '',
    )
    .join('');
}

function lastHumanIndex(messages: BaseMessage[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (HumanMessage.isInstance(messages[index])) return index;
  }
  return -1;
}

/** A stateless, network-free model for the E2E test server. */
class E2eModel extends BaseChatModel {
  constructor(private readonly role: E2eModelRole) {
    super({});
  }

  _llmType(): string {
    return 'e2e-fake-model';
  }

  bindTools() {
    return this;
  }

  private responseFor(messages: BaseMessage[]): E2eResponse {
    switch (this.role) {
      case 'reply':
        return this.replyResponse(messages);
      case 'title':
        return { type: 'text', chunks: [this.titleResponse(messages)] };
      case 'followUp':
        return {
          type: 'text',
          chunks: [
            'What should I try next?\nCan you explain that simply?\nShow me another example?',
          ],
        };
      case 'summary':
        return { type: 'text', chunks: ['E2E summary of the conversation.'] };
      case 'translation':
        return { type: 'text', chunks: [this.translationResponse(messages)] };
    }
  }

  private replyResponse(messages: BaseMessage[]): E2eResponse {
    const humanIndex = lastHumanIndex(messages);
    const prompt = humanIndex >= 0 ? extractText(messages[humanIndex]) : '';

    if (prompt.includes('[e2e-fail]')) {
      throw new Error('E2E fake model failure');
    }

    const hasToolResult = messages
      .slice(humanIndex + 1)
      .some((message) => ToolMessage.isInstance(message));

    if (prompt.includes('[e2e-tool]')) {
      if (hasToolResult) {
        return { type: 'text', chunks: ['The calculator result is 42.'] };
      }
      return {
        type: 'tool',
        toolCall: { id: 'e2e-calculator-call', name: 'calculator', args: { expression: '6 * 7' } },
      };
    }

    return {
      type: 'text',
      chunks: ['STREAM_PART_ONE ', 'STREAM_PART_TWO ', `Reply to: ${prompt}`],
    };
  }

  private titleResponse(messages: BaseMessage[]): string {
    const humanIndex = lastHumanIndex(messages);
    const context = humanIndex >= 0 ? extractText(messages[humanIndex]) : '';
    const userLine = /^User: (.*)$/m.exec(context)?.[1] ?? context;
    const topic = userLine
      .replace(/\[e2e-[a-z-]+\]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return (topic ? `E2E ${topic}` : 'E2E Chat').slice(0, 80).trim();
  }

  private translationResponse(messages: BaseMessage[]): string {
    const humanIndex = lastHumanIndex(messages);
    const prompt = humanIndex >= 0 ? extractText(messages[humanIndex]) : '';
    const marker = 'Answer to translate:\n';
    const start = prompt.indexOf(marker);
    return (start >= 0 ? prompt.slice(start + marker.length) : prompt).trim() || 'E2E translation';
  }

  async _generate(
    messages: BaseMessage[],
    _options: this['ParsedCallOptions'],
    _runManager?: CallbackManagerForLLMRun,
  ): Promise<ChatResult> {
    const response = this.responseFor(messages);
    if (response.type === 'tool') {
      const message = new AIMessage({
        content: '',
        tool_calls: [{ ...response.toolCall, type: 'tool_call' }],
      });
      return { generations: [{ text: '', message }] };
    }

    const text = response.chunks.join('');
    return { generations: [{ text, message: new AIMessage(text) }] };
  }

  async *_streamResponseChunks(
    messages: BaseMessage[],
    options: this['ParsedCallOptions'],
    runManager?: CallbackManagerForLLMRun,
  ): AsyncGenerator<ChatGenerationChunk> {
    const response = this.responseFor(messages);
    if (response.type === 'tool') {
      const chunk = new ChatGenerationChunk({
        text: '',
        message: new AIMessageChunk({
          content: '',
          tool_call_chunks: [
            {
              type: 'tool_call_chunk',
              id: response.toolCall.id,
              name: response.toolCall.name,
              args: JSON.stringify(response.toolCall.args),
              index: 0,
            },
          ],
        }),
      });
      await runManager?.handleLLMNewToken(
        '',
        { prompt: 0, completion: 0 },
        undefined,
        undefined,
        undefined,
        { chunk },
      );
      yield chunk;
      return;
    }

    for (let index = 0; index < response.chunks.length; index += 1) {
      if (index > 0 && this.role === 'reply') {
        await delay(
          STREAM_DELAY_MS,
          undefined,
          options.signal ? { signal: options.signal } : undefined,
        );
      }
      const text = response.chunks[index];
      const chunk = new ChatGenerationChunk({
        text,
        message: new AIMessageChunk({ content: text }),
      });
      await runManager?.handleLLMNewToken(
        text,
        { prompt: 0, completion: 0 },
        undefined,
        undefined,
        undefined,
        { chunk },
      );
      yield chunk;
    }
  }
}

function assertE2eServerAllowed(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to start the E2E test server with NODE_ENV=production');
  }
}

function removeDirectory(directory: string): void {
  try {
    rmSync(directory, { recursive: true, force: true });
  } catch {
    // A lingering mongod can hold files on Windows; the next run retries cleanup.
  }
}

/** Removes MongoDB data from earlier runs that Playwright terminated before MongoMemoryServer could stop. */
function removeStaleMongoDirectories(): void {
  for (const entry of readdirSync(tmpdir(), { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name.startsWith(E2E_MONGO_DIR_PREFIX)) {
      removeDirectory(path.join(tmpdir(), entry.name));
    }
  }
}

async function main(): Promise<void> {
  assertE2eServerAllowed();

  process.env.NODE_ENV = 'test';
  process.env.PORT = String(E2E_PORT);
  process.env.REDIS_URL = 'redis://127.0.0.1:6379';
  process.env.TRUSTED_PROXIES = '';
  process.env.JWT_ACCESS_SECRET = 'e2e-access-secret-at-least-32-characters-long';
  process.env.JWT_REFRESH_SECRET = 'e2e-refresh-secret-at-least-32-characters-long';
  delete process.env.COHERE_API_KEY;
  delete process.env.DAILY_MESSAGE_LIMIT;
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.GOOGLE_CALLBACK_URL;

  removeStaleMongoDirectories();
  const mongoDir = mkdtempSync(path.join(tmpdir(), E2E_MONGO_DIR_PREFIX));
  process.on('exit', () => removeDirectory(mongoDir));

  const { MongoMemoryServer } = await import('mongodb-memory-server');
  const mongo = await MongoMemoryServer.create({ instance: { dbPath: mongoDir } });
  process.env.MONGO_URI = mongo.getUri();

  const [
    { default: mongoose },
    { createApp },
    { buildAgent },
    { buildTitleAgent },
    { buildFollowUpAgent },
    { buildSummaryAgent },
    { buildTranslationAgent },
  ] = await Promise.all([
    import('mongoose'),
    import('../app.js'),
    import('../agent/agent.js'),
    import('../agent/titleAgent.js'),
    import('../agent/followUpAgent.js'),
    import('../agent/summaryAgent.js'),
    import('../agent/translateAgent.js'),
  ]);

  await mongoose.connect(mongo.getUri());

  const app = createApp({
    buildAgent: (_model, disabledTools, style, extraPrompt) =>
      buildAgent(new E2eModel('reply'), disabledTools, style, extraPrompt),
    buildTitleAgent: () => buildTitleAgent(new E2eModel('title')),
    buildFollowUpAgent: () => buildFollowUpAgent(new E2eModel('followUp')),
    buildSummaryAgent: () => buildSummaryAgent(new E2eModel('summary')),
    buildTranslationAgent: () => buildTranslationAgent(new E2eModel('translation')),
  });

  const server = await new Promise<Server>((resolve, reject) => {
    const listener = app.listen(E2E_PORT, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  console.info(`E2E test server listening on http://127.0.0.1:${E2E_PORT}`);

  let closing = false;
  const shutdown = (signal: string) => {
    if (closing) return;
    closing = true;
    console.info(`E2E test server shutting down (${signal})`);
    server.close(() => {
      void (async () => {
        try {
          await mongoose.disconnect();
        } finally {
          await mongo.stop();
          removeDirectory(mongoDir);
        }
      })().finally(() => process.exit(0));
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
