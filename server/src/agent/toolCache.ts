import type { DynamicStructuredTool, StructuredToolInterface } from '@langchain/core/tools';
import { tool } from 'langchain';
import { logJson } from '../middleware/requestId.middleware.js';

const MAX_SAVED_RESULTS = 500;
const MAX_RESULT_BYTES = 20 * 1024;

type SavedResult = { result: Promise<unknown>; expiresAt: number };

function sizeInBytes(value: unknown): number {
  return Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value));
}

/** Creates a cache and returns a wrapper that adds it to a tool without changing the tool itself. */
export function createToolCache() {
  // A Map remembers the order of its keys, so the first key is always the least recently used one.
  const saved = new Map<string, SavedResult>();

  function callOnce(original: DynamicStructuredTool, ttlMs: number, input: unknown): Promise<unknown> {
    // The schema has already checked the input and put its fields in order, so equal inputs give equal keys.
    const key = JSON.stringify([original.name, input]);
    const hit = saved.get(key);
    saved.delete(key);

    if (hit && Date.now() < hit.expiresAt) {
      saved.set(key, hit);
      logJson('info', { event: 'tool_cache_hit', tool: original.name });
      return hit.result;
    }

    logJson('info', { event: 'tool_cache_miss', tool: original.name });
    // The call gets its own signal. With the caller's signal, one user's stop would fail everyone who waits for it.
    const result = Promise.resolve(original.func(input, undefined, { signal: new AbortController().signal }));
    // Saving the promise right away lets equal requests share this call. Its time starts when the result arrives.
    const pending: SavedResult = { result, expiresAt: Infinity };
    saved.set(key, pending);
    if (saved.size > MAX_SAVED_RESULTS) saved.delete(saved.keys().next().value!);

    result
      .then((value) => {
        // A call that was removed while it was loading stays removed and leaves any newer call for this key alone.
        if (saved.get(key) !== pending) return;
        if (sizeInBytes(value) > MAX_RESULT_BYTES) saved.delete(key);
        else saved.set(key, { result, expiresAt: Date.now() + ttlMs });
      })
      .catch(() => {
        if (saved.get(key) === pending) saved.delete(key);
      });
    return result;
  }

  return function withCache(original: DynamicStructuredTool, ttlMs: number): StructuredToolInterface {
    // tool() stops waiting when its own caller stops, so only the real call has to be shared.
    return tool((input) => callOnce(original, ttlMs, input), {
      name: original.name,
      description: original.description,
      schema: original.schema,
      responseFormat: original.responseFormat,
    });
  };
}
