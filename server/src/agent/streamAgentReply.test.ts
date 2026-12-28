
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AIMessage, ToolMessage } from '@langchain/core/messages';
import { buildAgent } from './agent.js';
import { streamAgentReply } from './streamAgentReply.js';
import { ScriptedModel } from '../test/scriptedModel.js';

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
      name: 'calculator',
      status: 'started',
    });

    expect(events).toContainEqual({
      type: 'tool',
      name: 'calculator',
      status: 'finished',
    });

    expect(events.at(-1)).toEqual(
      expect.objectContaining({
        type: 'done',
        text: 'The result is 449.82.',
        toolsUsed: ['calculator'],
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
   });
 });
});
