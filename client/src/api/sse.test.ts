import { describe, expect, it } from 'vitest';
import { readSseStream } from './sse.ts';

describe('readSseStream', () => {
  it('parses split CRLF events and a final event without a trailing blank line', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(': ping\r\n\r\n'));
        controller.enqueue(encoder.encode('data: {"type":"token","text":"Hello"}\r'));
        controller.enqueue(encoder.encode('\n\r\ndata: {"type":"done","messageId":"m1","text":"Hello","toolsUsed":[]}'));
        controller.close();
      },
    });

    const events = [];
    for await (const event of readSseStream(stream)) events.push(event);
    expect(events).toEqual([
      { type: 'token', text: 'Hello' },
      { type: 'done', messageId: 'm1', text: 'Hello', toolsUsed: [] },
    ]);
  });

  it('reads the event name from named server events', async () => {
    const stream = new Response(
      'event: tool\ndata: {"id":"call-1","name":"calculator","status":"started"}\n\n'
      + 'event: token\ndata: {"text":"4"}\n\n'
      + 'event: done\ndata: {"messageId":"m1","text":"4","toolsUsed":["calculator"],"sources":[{"title":"npm Registry","url":"https://registry.npmjs.org/"}]}\n\n',
    ).body!;

    const events = [];
    for await (const event of readSseStream(stream)) events.push(event);
    expect(events).toEqual([
      { type: 'tool', id: 'call-1', name: 'calculator', status: 'started' },
      { type: 'token', text: '4' },
      { type: 'done', messageId: 'm1', text: '4', toolsUsed: ['calculator'] , sources: [{ title: 'npm Registry', url: 'https://registry.npmjs.org/', },], },
    ]);
  });
  it('preserves sanitized tool steps on done events', async () => {
    const stream = new Response(
      'event: tool\ndata: {"id":"call-1","name":"calculator","status":"finished","input":"expression: 2 + 2"}\n\n'
      + 'event: done\ndata: {"messageId":"m1","text":"4","toolsUsed":["calculator"],'
      + '"toolSteps":[{"name":"calculator","input":"expression: 2 + 2"}]}\n\n',
    ).body!;

    const events = [];
    for await (const event of readSseStream(stream)) events.push(event);
    expect(events).toEqual([
      { type: 'tool', id: 'call-1', name: 'calculator', status: 'finished', input: 'expression: 2 + 2' },
      {
        type: 'done',
        messageId: 'm1',
        text: '4',
        toolsUsed: ['calculator'],
        toolSteps: [{ name: 'calculator', input: 'expression: 2 + 2' }],
      },
    ]);
  });
  it('preserves token usage on done events', async () => {
    const stream = new Response(
      'event: done\ndata: {"messageId":"m1","text":"Hi","toolsUsed":[],"usage":{"inputTokens":12,"outputTokens":5,"isEstimated":true}}\n\n',
    ).body!;

    const events = [];
    for await (const event of readSseStream(stream)) events.push(event);
    expect(events).toEqual([
      {
        type: 'done',
        messageId: 'm1',
        text: 'Hi',
        toolsUsed: [],
        usage: { inputTokens: 12, outputTokens: 5, isEstimated: true },
      },
    ]);
  });
});
