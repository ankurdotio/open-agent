import { describe, expect, it } from 'vitest';
import { AIMessage } from '@langchain/core/messages';
import { buildAgent } from './agent.js';
import { streamAgentReply } from './streamAgentReply.js';
import { ScriptedModel } from '../test/scriptedModel.js';

async function collect(
  generator: AsyncGenerator<Awaited<ReturnType<typeof streamAgentReply>> extends AsyncGenerator<infer T> ? T : never>,
) {
  const events = [];
  for await (const event of generator) events.push(event);
  return events;
}

describe('streamAgentReply', () => {
  it('streams a plain answer as tokens and a final event', async () => {
    const agent = buildAgent(new ScriptedModel([new AIMessage('Hello there.')]));
    const events = await collect(streamAgentReply(agent, [{ role: 'user', content: 'Hello' }]));

    expect(events).toContainEqual({ type: 'token', text: 'Hello there.' });
    expect(events.at(-1)).toEqual(
      expect.objectContaining({
        type: 'done',
        text: 'Hello there.',
        toolsUsed: [],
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
    const events = await collect(streamAgentReply(agent, [{ role: 'user', content: 'Calculate 18% of 2499' }]));

    expect(events).toContainEqual({ type: 'tool', name: 'calculator', status: 'started' });
    expect(events).toContainEqual({ type: 'tool', name: 'calculator', status: 'finished' });
    expect(events.at(-1)).toEqual(
      expect.objectContaining({
        type: 'done',
        text: 'The result is 449.82.',
        toolsUsed: ['calculator'],
      }),
    );
  });

  it('propagates an already-aborted signal', async () => {
    const controller = new AbortController();
    controller.abort();
    const agent = buildAgent(new ScriptedModel([new AIMessage('Unused')]));
    const generator = streamAgentReply(agent, [{ role: 'user', content: 'Hello' }], controller.signal);

    await expect(generator.next()).rejects.toThrow();
  });

  it('marks usage as estimated when a multi-turn reply is missing usage metadata on one turn', async () => {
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

    expect(events.at(-1)).toEqual(
      expect.objectContaining({
        type: 'done',
        text: 'The result is 449.82.',
        toolsUsed: ['calculator'],
        usage: {
          inputTokens: 40,
          outputTokens: 15,
          isEstimated: true,
        },
      }),
    );
  });
});
