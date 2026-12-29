import type { StructuredToolInterface } from '@langchain/core/tools';
import * as registeredTools from '../tools/index.tools.js';
import { createToolCache } from './toolCache.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * How long the result of a tool is saved. Tools that are not listed here are never cached.
 * Never list a tool that must answer fresh each time, such as current_time or safe_joke. Never list one that
 * depends on the user either, because everyone shares the saved results.
 */
const CACHE_TIMES: Readonly<Record<string, number>> = {
  get_current_weather: 10 * MINUTE,
  npm_package_info: HOUR,
  public_holidays: 24 * HOUR,
  tv_show_info: HOUR,
};

/** Validates registry names, descriptions, and uniqueness before the agent starts. */
export function validateTools(tools: readonly StructuredToolInterface[]): StructuredToolInterface[] {
  const seen = new Set<string>();
  for (const registeredTool of tools) {
    if (!/^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(registeredTool.name) || registeredTool.name.length > 64) {
      throw new Error(`Tool name "${registeredTool.name}" must be snake_case and at most 64 characters`);
    }
    if (registeredTool.description.length < 20) {
      throw new Error(`Tool "${registeredTool.name}" must have a description of at least 20 characters`);
    }
    if (seen.has(registeredTool.name)) {
      throw new Error(`Duplicate tool name "${registeredTool.name}"`);
    }
    seen.add(registeredTool.name);
  }
  return [...tools];
}

const withCache = createToolCache();

/** The validated tools explicitly registered in index.tools.ts, with a cache in front of the listed ones. */
export const tools = validateTools(
  Object.values(registeredTools).map((registeredTool) => {
    const cacheTime = CACHE_TIMES[registeredTool.name];
    return cacheTime ? withCache(registeredTool, cacheTime) : registeredTool;
  }),
);
