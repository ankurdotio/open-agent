
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AIMessage, AIMessageChunk, ToolMessage } from '@langchain/core/messages';
import { buildAgent } from './agent.js';
import { streamAgentReply } from './streamAgentReply.js';
import { ScriptedModel } from '../test/scriptedModel.js';

type Agent = Parameters<typeof streamAgentReply>[0];

async function collect(
  generator: AsyncGenerator<
    Awaited<ReturnType<typeof streamAgentReply>> extends AsyncGenerator<infer T>
      ? T
      : never
  >,
) {
  const events = [];
  for await (const event of generator) events.push(event);
  return events;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function fakeAgent(turns: Array<Array<AIMessage | AIMessageChunk | ToolMessage>>): Agent {
  const agent = {
    async *stream() {
      for (const turn of turns) {
        for (const message of turn) yield [message, { langgraph_node: 'model' }] as const;
      }
    },
  };
  return agent as unknown as Agent;
}

describe('streamAgentReply', () => {
  it('streams a plain answer as tokens and a final event', async () => {
    const agent = buildAgent(new ScriptedModel([new AIMessage('Hello there.')]));

    const events = await collect(
      streamAgentReply(agent, [{ role: 'user', content: 'Hello' }]),
    );

    expect(events).toContainEqual({ type: 'token', text: 'Hello there.' });
    expect(events.at(-1)).toEqual(
      expect.objectContaining({
        type: 'done',
        text: 'Hello there.',
        toolsUsed: [],
        toolSteps: [],
        sources: [],
      }),
    );
  });

  it('reports a tool call and includes the tool result in the final answer', async () => {
    const agent = buildAgent(
      new ScriptedModel([
        new AIMessage({
          content: 'Checking that calculation.',
          tool_calls: [
            {
              name: 'calculator',
              args: { expression: '18 * 2499 / 100' },
              id: 'calculator-call',
              type: 'tool_call',
            },
          ],
        }),
        new AIMessage('The result is 449.82.'),
      ]),
    );

    const events = await collect(
      streamAgentReply(agent, [
        { role: 'user', content: 'Calculate 18% of 2499' },
      ]),
    );

    expect(events).toContainEqual({
      type: 'tool',
      id: 'calculator-call',
      name: 'calculator',
      status: 'started',
    });
    expect(events).toContainEqual({
      type: 'tool',
      id: 'calculator-call',
      name: 'calculator',
      status: 'finished',
      input: 'expression: 18 * 2499 / 100',
    });
    expect(events.at(-1)).toEqual(
      expect.objectContaining({
        type: 'done',
        text: 'The result is 449.82.',
        toolsUsed: ['calculator'],
        toolSteps: [{ name: 'calculator', input: 'expression: 18 * 2499 / 100' }],
        sources: [],
      }),
    );
  });

  it('collects sources from tool artifacts', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        name: 'express',
        version: '5.1.0',
        description: 'Fast web framework',
      }),
    );

    vi.stubGlobal('fetch', fetchMock);

    const agent = buildAgent(
      new ScriptedModel([
        new AIMessage({
          content: 'Checking the npm package.',
          tool_calls: [
            {
              name: 'npm_package_info',
              args: { packageName: 'express' },
              id: 'npm-call',
              type: 'tool_call',
            },
          ],
        }),
        new AIMessage('Express latest version is 5.1.0.'),
      ]),
    );

    const events = await collect(
      streamAgentReply(agent, [
        { role: 'user', content: 'What is the latest Express version?' },
      ]),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(events.at(-1)).toEqual(
      expect.objectContaining({
        type: 'done',
        text: 'Express latest version is 5.1.0.',
        toolsUsed: ['npm_package_info'],
        sources: [
          {
            title: 'npm Registry',
            url: 'https://registry.npmjs.org/',
          },
        ],
      }),
    );
  });

  it('rejects unapproved and secret-bearing sources from tool artifacts', async () => {
    const toolMessage = new ToolMessage({
      content: 'Package information retrieved.',
      tool_call_id: 'npm-call',
      name: 'npm_package_info',
      artifact: {
        sources: [
          {
            title: 'Unknown host',
            url: 'https://evil.example.com/',
          },
          {
            title: 'Secret URL',
            url: 'https://registry.npmjs.org/?api_key=secret123',
          },
          {
            title: 'Credentials',
            url: 'https://user:password@registry.npmjs.org/',
          },
        ],
      },
    });

    const agent = {
      stream: async () =>
        (async function* () {
          yield [toolMessage, {}];
        })(),
    } as unknown as Parameters<typeof streamAgentReply>[0];

    const events = await collect(
      streamAgentReply(agent, [
        { role: 'user', content: 'Check this package.' },
      ]),
    );

    expect(events.at(-1)).toEqual(
      expect.objectContaining({
        type: 'done',
        sources: [],
      }),
    );
  });

  it('propagates an already-aborted signal', async () => {
    const controller = new AbortController();
    controller.abort();

    const agent = buildAgent(new ScriptedModel([new AIMessage('Unused')]));

    const generator = streamAgentReply(
      agent,
      [{ role: 'user', content: 'Hello' }],
      controller.signal,
    );

    await expect(generator.next()).rejects.toThrow();
  });

  it('omits usage when a multi-turn reply is missing usage metadata on one turn', async () => {
    const agent = buildAgent(
      new ScriptedModel([
        new AIMessage({
          content: 'Checking that calculation.',
          tool_calls: [
            {
              name: 'calculator',
              args: { expression: '18 * 2499 / 100' },
              id: 'calculator-call',
              type: 'tool_call',
            },
          ],
          usage_metadata: {
            input_tokens: 40,
            output_tokens: 15,
            total_tokens: 55,
          },
        }),
        new AIMessage('The result is 449.82.'),
      ]),
    );
    const events = await collect(
      streamAgentReply(agent, [{ role: 'user', content: 'Calculate 18% of 2499' }]),
    );

    expect(events.at(-1)).toEqual({
      type: 'done',
      text: 'The result is 449.82.',
      toolsUsed: ['calculator'],
      sources: [],
      toolSteps: [{ name: 'calculator', input: 'expression: 18 * 2499 / 100' }],
    });
  });

  it('aggregates streamed tool arguments by call id and emits one start and finish per call', async () => {
    const agent = fakeAgent([
      [
        new AIMessageChunk({
          content: '',
          tool_call_chunks: [
            { name: 'calculator', args: '{"expres', id: 'call-1', index: 0, type: 'tool_call_chunk' },
          ],
        }),
        new AIMessageChunk({
          content: '',
          tool_call_chunks: [
            { args: 'sion":"2 + 2"}', index: 0, type: 'tool_call_chunk' },
          ],
        }),
        new ToolMessage({ content: '4', name: 'calculator', tool_call_id: 'call-1' }),
        new AIMessage('The answer is 4.'),
      ],
    ]);

    const events = await collect(streamAgentReply(agent, [{ role: 'user', content: 'What is 2 + 2?' }]));

    expect(events.filter((event) => event.type === 'tool')).toEqual([
      { type: 'tool', id: 'call-1', name: 'calculator', status: 'started' },
      { type: 'tool', id: 'call-1', name: 'calculator', status: 'finished', input: 'expression: 2 + 2' },
    ]);
    expect(events.at(-1)).toEqual(
      expect.objectContaining({
        type: 'done',
        text: 'The answer is 4.',
        toolsUsed: ['calculator'],
        toolSteps: [{ name: 'calculator', input: 'expression: 2 + 2' }],
      }),
    );
  });

  it('correlates interleaved streamed calls by call id and preserves their finish order', async () => {
    const agent = fakeAgent([
      [
        new AIMessageChunk({
          content: '',
          tool_call_chunks: [
            { name: 'calculator', args: '{"expression":"1 +', id: 'call-a', index: 0, type: 'tool_call_chunk' },
            { name: 'get_current_weather', args: '{"place":"Pu', id: 'call-b', index: 1, type: 'tool_call_chunk' },
          ],
        }),
        new AIMessageChunk({
          content: '',
          tool_call_chunks: [
            { args: ' 1"}', index: 0, type: 'tool_call_chunk' },
            { args: 'ne"}', index: 1, type: 'tool_call_chunk' },
          ],
        }),
        new ToolMessage({ content: '2', name: 'calculator', tool_call_id: 'call-a' }),
        new ToolMessage({ content: 'Pune is sunny', name: 'get_current_weather', tool_call_id: 'call-b' }),
        new AIMessage('It is sunny and 1 + 1 = 2.'),
      ],
    ]);

    const events = await collect(streamAgentReply(agent, [{ role: 'user', content: 'Check both' }]));

    expect(events.filter((event) => event.type === 'tool')).toEqual([
      { type: 'tool', id: 'call-a', name: 'calculator', status: 'started' },
      { type: 'tool', id: 'call-b', name: 'get_current_weather', status: 'started' },
      { type: 'tool', id: 'call-a', name: 'calculator', status: 'finished', input: 'expression: 1 + 1' },
      { type: 'tool', id: 'call-b', name: 'get_current_weather', status: 'finished', input: 'place: Pune' },
    ]);
    expect(events.at(-1)).toEqual(
      expect.objectContaining({
        toolSteps: [
          { name: 'calculator', input: 'expression: 1 + 1' },
          { name: 'get_current_weather', input: 'place: Pune' },
        ],
      }),
    );
  });

  it('keeps the started id stable when a tool message carries a different call id', async () => {
    const agent = fakeAgent([
      [
        new AIMessageChunk({
          content: '',
          tool_call_chunks: [
            { name: 'calculator', args: '{"expression":"6 * 7"}', index: 0, type: 'tool_call_chunk' },
          ],
        }),
        new ToolMessage({ content: '42', name: 'calculator', tool_call_id: 'provider-id' }),
        new AIMessage('42'),
      ],
    ]);

    const events = await collect(streamAgentReply(agent, [{ role: 'user', content: '6 * 7?' }]));
    const toolEvents = events.filter((event) => event.type === 'tool');

    expect(toolEvents).toEqual([
      { type: 'tool', id: 'calculator-0', name: 'calculator', status: 'started' },
      { type: 'tool', id: 'calculator-0', name: 'calculator', status: 'finished', input: 'expression: 6 * 7' },
    ]);
  });

  it('keeps a started id when the provider id arrives on a later chunk', async () => {
    const agent = fakeAgent([
      [
        new AIMessageChunk({
          content: '',
          tool_call_chunks: [
            { name: 'calculator', args: '{"expression":"6', index: 0, type: 'tool_call_chunk' },
          ],
        }),
        new AIMessageChunk({
          content: '',
          tool_call_chunks: [
            { args: ' * 7"}', id: 'provider-late', index: 0, type: 'tool_call_chunk' },
          ],
        }),
        new ToolMessage({ content: '42', name: 'calculator', tool_call_id: 'provider-late' }),
        new AIMessage('42'),
      ],
    ]);

    const events = await collect(streamAgentReply(agent, [{ role: 'user', content: '6 * 7?' }]));

    expect(events.filter((event) => event.type === 'tool')).toEqual([
      { type: 'tool', id: 'calculator-0', name: 'calculator', status: 'started' },
      { type: 'tool', id: 'calculator-0', name: 'calculator', status: 'finished', input: 'expression: 6 * 7' },
    ]);
  });

  it('keeps both steps when a provider reuses a tool call id in a later turn', async () => {
    const agent = fakeAgent([
      [
        new AIMessageChunk({
          content: '',
          tool_call_chunks: [
            { name: 'calculator', args: '{"expression":"1 + 1"}', id: 'call-1', index: 0, type: 'tool_call_chunk' },
          ],
        }),
        new ToolMessage({ content: '2', name: 'calculator', tool_call_id: 'call-1' }),
        new AIMessageChunk({
          content: '',
          tool_call_chunks: [
            { name: 'calculator', args: '{"expression":"2 + 2"}', id: 'call-1', index: 0, type: 'tool_call_chunk' },
          ],
        }),
        new ToolMessage({ content: '4', name: 'calculator', tool_call_id: 'call-1' }),
        new AIMessage('The answers are 2 and 4.'),
      ],
    ]);

    const events = await collect(streamAgentReply(agent, [{ role: 'user', content: 'Add twice' }]));

    expect(events.filter((event) => event.type === 'tool')).toEqual([
      { type: 'tool', id: 'call-1', name: 'calculator', status: 'started' },
      { type: 'tool', id: 'call-1', name: 'calculator', status: 'finished', input: 'expression: 1 + 1' },
      { type: 'tool', id: 'call-1-1', name: 'calculator', status: 'started' },
      { type: 'tool', id: 'call-1-1', name: 'calculator', status: 'finished', input: 'expression: 2 + 2' },
    ]);
    expect(events.at(-1)).toEqual(
      expect.objectContaining({
        type: 'done',
        text: 'The answers are 2 and 4.',
        toolsUsed: ['calculator'],
        toolSteps: [
          { name: 'calculator', input: 'expression: 1 + 1' },
          { name: 'calculator', input: 'expression: 2 + 2' },
        ],
      }),
    );
  });

  it('keeps transient attachment text out of tool events and final steps', async () => {
    const attachmentText = 'Private notes: launch at dawn.';
    const agent = fakeAgent([
      [
        new AIMessage({
          content: '',
          tool_calls: [
            {
              name: 'calculator',
              args: { expression: '1 + 1' },
              id: 'safe-call',
              type: 'tool_call',
            },
            {
              name: 'book_search',
              args: { query: attachmentText },
              id: 'leaky-call',
              type: 'tool_call',
            },
          ],
        }),
        new ToolMessage({ content: '2', name: 'calculator', tool_call_id: 'safe-call' }),
        new ToolMessage({ content: 'none', name: 'book_search', tool_call_id: 'leaky-call' }),
        new AIMessage('Done.'),
      ],
    ]);

    const events = await collect(
      streamAgentReply(agent, [{ role: 'user', content: 'Check the file' }], undefined, attachmentText),
    );

    expect(JSON.stringify(events)).not.toContain(attachmentText);
    expect(events).toContainEqual({
      type: 'tool',
      id: 'safe-call',
      name: 'calculator',
      status: 'finished',
      input: 'expression: 1 + 1',
    });
    expect(events).toContainEqual({
      type: 'tool',
      id: 'leaky-call',
      name: 'book_search',
      status: 'finished',
      input: 'query: [redacted]',
    });
    expect(events.at(-1)).toEqual(
      expect.objectContaining({
        type: 'done',
        toolSteps: [
          { name: 'calculator', input: 'expression: 1 + 1' },
          { name: 'book_search', input: 'query: [redacted]' },
        ],
      }),
    );
  });

  it('never exposes fields outside the tool allowlist or outputs', async () => {
    const agent = fakeAgent([
      [
        new AIMessage({
          content: '',
          tool_calls: [
            {
              name: 'calculator',
              args: {
                expression: '1 + 1',
                apiKey: 'sk-secret-value-1234567890',
                nested: { token: 'hidden-nested-secret' },
              },
              id: 'call-safe',
              type: 'tool_call',
            },
            {
              name: 'unknown_tool',
              args: { query: 'hidden-unknown-secret' },
              id: 'call-unknown',
              type: 'tool_call',
            },
          ],
        }),
        new ToolMessage({ content: 'raw-tool-output-secret', name: 'calculator', tool_call_id: 'call-safe' }),
        new ToolMessage({ content: 'raw-unknown-output-secret', name: 'unknown_tool', tool_call_id: 'call-unknown' }),
        new AIMessage('Done.'),
      ],
    ]);

    const events = await collect(streamAgentReply(agent, [{ role: 'user', content: 'Check safety' }]));
    const serialized = JSON.stringify(events);

    expect(events).toContainEqual({
      type: 'tool',
      id: 'call-safe',
      name: 'calculator',
      status: 'finished',
      input: 'expression: 1 + 1',
    });
    expect(events).toContainEqual({
      type: 'tool',
      id: 'call-unknown',
      name: 'unknown_tool',
      status: 'finished',
      input: '',
    });
    expect(serialized).not.toContain('sk-secret');
    expect(serialized).not.toContain('hidden-nested-secret');
    expect(serialized).not.toContain('hidden-unknown-secret');
    expect(serialized).not.toContain('raw-tool-output-secret');
    expect(serialized).not.toContain('raw-unknown-output-secret');
  });
});
