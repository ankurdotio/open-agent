import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolMessage } from '@langchain/core/messages';
import { tool } from 'langchain';
import { z } from 'zod';
import { createToolCache } from './toolCache.js';

const MINUTE = 60_000;

type Input = { city: string; days?: number };
type Run = (input: Input, config: { signal?: AbortSignal }) => unknown;

/** Creates a lookup tool whose work is done by the given mock. */
function lookupTool(run: Run, name = 'city_lookup') {
  return tool(run, {
    name,
    description: 'Looks up a fake city value for the cache tests.',
    schema: z.object({ city: z.string().trim(), days: z.number().optional() }),
  });
}

/** Answers after the given time, like a slow API. Fails if its own signal is stopped first. */
function slowRun(ms: number, answer: () => unknown = () => 'Sunny') {
  return vi.fn<Run>(
    (_input, config) =>
      new Promise((resolve, reject) => {
        config.signal?.addEventListener('abort', () => reject(new Error('The real call was stopped')));
        setTimeout(() => {
          try {
            resolve(answer());
          } catch (error) {
            reject(error);
          }
        }, ms);
      }),
  );
}

describe('tool cache', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps the name, description and schema of the tool', () => {
    const original = lookupTool(() => 'Sunny');
    const cached = createToolCache()(original, MINUTE);

    expect(cached.name).toBe(original.name);
    expect(cached.description).toBe(original.description);
    expect(cached.schema).toBe(original.schema);
  });

  it('returns the saved result until its time is up', async () => {
    const run = vi.fn<Run>().mockResolvedValueOnce('Sunny').mockResolvedValueOnce('Rainy');
    const cached = createToolCache()(lookupTool(run), 10 * MINUTE);

    expect(await cached.invoke({ city: 'Pune' })).toBe('Sunny');
    vi.advanceTimersByTime(10 * MINUTE - 1);
    expect(await cached.invoke({ city: 'Pune' })).toBe('Sunny');
    expect(run).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    expect(await cached.invoke({ city: 'Pune' })).toBe('Rainy');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('starts counting the time when the result arrives', async () => {
    const run = slowRun(5_000);
    const cached = createToolCache()(lookupTool(run), MINUTE);

    const first = cached.invoke({ city: 'Pune' });
    await vi.advanceTimersByTimeAsync(5_000);
    await first;
    await vi.advanceTimersByTimeAsync(MINUTE - 1);
    await cached.invoke({ city: 'Pune' });

    expect(run).toHaveBeenCalledTimes(1);
  });

  it('uses the checked input, so field order and extra spaces do not matter', async () => {
    const run = vi.fn<Run>().mockResolvedValue('Sunny');
    const cached = createToolCache()(lookupTool(run), MINUTE);

    await cached.invoke({ city: 'Pune', days: 3 });
    await cached.invoke({ days: 3, city: ' Pune ' });

    expect(run).toHaveBeenCalledTimes(1);
  });

  it('ignores the order of nested fields but not of list items', async () => {
    const run = vi.fn().mockResolvedValue('Saved');
    const original = tool(run, {
      name: 'nested_lookup',
      description: 'Looks up nested values for the cache tests.',
      schema: z.object({ place: z.object({ city: z.string(), state: z.string() }), tags: z.array(z.string()) }),
    });
    const cached = createToolCache()(original, MINUTE);

    await cached.invoke({ place: { city: 'Pune', state: 'MH' }, tags: ['a', 'b'] });
    await cached.invoke({ tags: ['a', 'b'], place: { state: 'MH', city: 'Pune' } });
    expect(run).toHaveBeenCalledTimes(1);

    await cached.invoke({ place: { city: 'Pune', state: 'MH' }, tags: ['b', 'a'] });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('never mixes up different inputs or different tools', async () => {
    const withCache = createToolCache();
    const weather = withCache(lookupTool(({ city }) => `Weather in ${city}`, 'city_weather'), MINUTE);
    const news = withCache(lookupTool(({ city }) => `News from ${city}`, 'city_news'), MINUTE);

    expect(await weather.invoke({ city: 'Pune' })).toBe('Weather in Pune');
    expect(await weather.invoke({ city: 'Delhi' })).toBe('Weather in Delhi');
    expect(await news.invoke({ city: 'Pune' })).toBe('News from Pune');
  });

  it('makes one real call for ten equal requests at the same time', async () => {
    const run = slowRun(1_000);
    const cached = createToolCache()(lookupTool(run), MINUTE);

    const requests = Promise.all(Array.from({ length: 10 }, () => cached.invoke({ city: 'Pune' })));
    await vi.advanceTimersByTimeAsync(1_000);

    expect(await requests).toEqual(Array(10).fill('Sunny'));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('gives an error to everyone who waited but never saves it', async () => {
    const answer = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('Service is down');
      })
      .mockReturnValueOnce('Sunny');
    const run = slowRun(1_000, answer);
    const cached = createToolCache()(lookupTool(run), MINUTE);

    const requests = Promise.allSettled([cached.invoke({ city: 'Pune' }), cached.invoke({ city: 'Pune' })]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await requests).map((request) => request.status)).toEqual(['rejected', 'rejected']);
    expect(run).toHaveBeenCalledTimes(1);

    const retry = cached.invoke({ city: 'Pune' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await retry).toBe('Sunny');
  });

  it('answers the others when the caller who started the request stops', async () => {
    const run = slowRun(1_000);
    const cached = createToolCache()(lookupTool(run), MINUTE);
    const stop = new AbortController();

    const first = cached.invoke({ city: 'Pune' }, { signal: stop.signal });
    const stopped = expect(first).rejects.toThrow(/abort/i);
    const second = cached.invoke({ city: 'Pune' });
    await vi.advanceTimersByTimeAsync(500);
    stop.abort();
    await stopped;
    await vi.advanceTimersByTimeAsync(500);

    expect(await second).toBe('Sunny');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('stops only the waiting caller who asked for it', async () => {
    const run = slowRun(1_000);
    const cached = createToolCache()(lookupTool(run), MINUTE);
    const stop = new AbortController();

    const first = cached.invoke({ city: 'Pune' });
    const stopped = expect(cached.invoke({ city: 'Pune' }, { signal: stop.signal })).rejects.toThrow(/abort/i);
    await vi.advanceTimersByTimeAsync(500);
    stop.abort();
    await stopped;
    await vi.advanceTimersByTimeAsync(500);

    expect(await first).toBe('Sunny');
  });

  it('removes the least recently used result when more than 500 are saved', async () => {
    const run = vi.fn<Run>(({ city }) => city);
    const cached = createToolCache()(lookupTool(run), MINUTE);

    for (let index = 0; index < 500; index += 1) await cached.invoke({ city: `City ${index}` });
    await cached.invoke({ city: 'City 0' });
    expect(run).toHaveBeenCalledTimes(500);

    await cached.invoke({ city: 'City 500' });
    await cached.invoke({ city: 'City 0' });
    expect(run).toHaveBeenCalledTimes(501);
    await cached.invoke({ city: 'City 1' });
    expect(run).toHaveBeenCalledTimes(502);
  });

  it('keeps the limit when more than 500 requests are waiting', async () => {
    const run = slowRun(1_000);
    const cached = createToolCache()(lookupTool(run), MINUTE);

    const requests = Promise.all(
      Array.from({ length: 501 }, (_, index) => cached.invoke({ city: `City ${index}` })),
    );
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await requests).toHaveLength(501);

    await cached.invoke({ city: 'City 500' });
    expect(run).toHaveBeenCalledTimes(501);
    const removed = cached.invoke({ city: 'City 0' });
    await vi.advanceTimersByTimeAsync(1_000);
    await removed;
    expect(run).toHaveBeenCalledTimes(502);
  });

  it.each([
    ['fails', () => Promise.reject(new Error('Service is down'))],
    ['returns more than 20 KB', () => Promise.resolve('a'.repeat(20 * 1024 + 1))],
  ])('keeps a newer call when an older removed call %s', async (_name, finishOldCall) => {
    let endOldCall = () => {};
    const run = vi
      .fn<Run>()
      .mockImplementationOnce(() => new Promise<void>((resolve) => (endOldCall = resolve)).then(finishOldCall))
      .mockImplementation(slowRun(1_000));
    const cached = createToolCache()(lookupTool(run), MINUTE);

    const oldCall = Promise.allSettled([cached.invoke({ city: 'Pune' })]);
    const others = Array.from({ length: 500 }, (_, index) => cached.invoke({ city: `City ${index}` }));
    const newCall = cached.invoke({ city: 'Pune' });
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(502);

    endOldCall();
    await oldCall;
    const thirdCall = cached.invoke({ city: 'Pune' });
    await vi.advanceTimersByTimeAsync(1_000);

    expect(await Promise.all([newCall, thirdCall])).toEqual(['Sunny', 'Sunny']);
    expect(run).toHaveBeenCalledTimes(502);
    await Promise.all(others);
  });

  it('does not save results over 20 KB', async () => {
    const allowed = 'अ'.repeat(6_826) + 'ab';
    expect(Buffer.byteLength(allowed)).toBe(20 * 1024);
    const run = vi.fn<Run>(({ city }) => (city === 'Small' ? allowed : `${allowed}c`));
    const cached = createToolCache()(lookupTool(run), MINUTE);

    await cached.invoke({ city: 'Small' });
    await cached.invoke({ city: 'Small' });
    expect(run).toHaveBeenCalledTimes(1);

    await cached.invoke({ city: 'Big' });
    expect(await cached.invoke({ city: 'Big' })).toBe(`${allowed}c`);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('keeps the artifact of a result and the ID of each tool call', async () => {
    const run = vi.fn().mockResolvedValue(['Sunny', { sources: ['https://example.com'] }]);
    const original = tool(run, {
      name: 'source_lookup',
      description: 'Looks up a value with its sources for the cache tests.',
      schema: z.object({ city: z.string() }),
      responseFormat: 'content_and_artifact',
    });
    const cached = createToolCache()(original, MINUTE);
    const call = (id: string): Promise<ToolMessage> =>
      cached.invoke({ type: 'tool_call', id, name: 'source_lookup', args: { city: 'Pune' } });

    for (const id of ['call-1', 'call-2']) {
      expect(await call(id)).toMatchObject({
        content: 'Sunny',
        artifact: { sources: ['https://example.com'] },
        tool_call_id: id,
      });
    }
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('logs hits and misses with the tool name but never the input', async () => {
    const cached = createToolCache()(lookupTool(() => 'Sunny'), MINUTE);

    await cached.invoke({ city: 'Secret place' });
    await cached.invoke({ city: 'Secret place' });

    const lines = vi.mocked(console.log).mock.calls.map(([line]) => String(line));
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { level: 'info', time: expect.any(String), event: 'tool_cache_miss', tool: 'city_lookup' },
      { level: 'info', time: expect.any(String), event: 'tool_cache_hit', tool: 'city_lookup' },
    ]);
    expect(lines.join()).not.toContain('Secret');
  });
});
