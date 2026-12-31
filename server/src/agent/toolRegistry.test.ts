import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { tool } from 'langchain';
import { z } from 'zod';
import * as registeredTools from '../tools/index.tools.js';
import { tools, validateTools } from './toolRegistry.js';

function fakeTool(name: string, description: string) {
  return tool(() => 'ok', { name, description, schema: z.object({}) });
}

describe('tool registry', () => {
  it('includes the built-in tools and every additional tool exported by index.tools.ts', () => {
    const names = tools.map(({ name }) => name);
    expect(names).toEqual(expect.arrayContaining(['calculator', 'current_time','get_current_weather']));
    expect(names).toEqual(Object.values(registeredTools).map(({ name }) => name));
  });

  describe('cached tools', () => {
    const MINUTE = 60_000;

    beforeEach(() => {
      vi.useFakeTimers();
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
      vi.stubEnv('CALENDARIFIC_API_KEY', 'test-key');
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    });

    it.each([
      {
        name: 'get_current_weather',
        input: { place: 'Pune' },
        minutes: 10,
        responses: [
          { results: [{ name: 'Pune', country: 'India', latitude: 18.5, longitude: 73.8 }] },
          { current: { temperature_2m: 25, weather_code: 0 } },
        ],
      },
      {
        name: 'public_holidays',
        input: { country: 'IN', year: 2026 },
        minutes: 24 * 60,
        responses: [
          { meta: { code: 200 }, response: { holidays: [{ name: 'Republic Day', date: { iso: '2026-01-26' } }] } },
        ],
      },
      {
        name: 'npm_package_info',
        input: { packageName: 'express' },
        minutes: 60,
        responses: [{ name: 'express', version: '5.1.0' }],
      },
      { name: 'tv_show_info', input: { name: 'Panchayat' }, minutes: 60, responses: [{ name: 'Panchayat' }] },
    ])('saves $name results for $minutes minutes', async ({ name, input, minutes, responses }) => {
      let requests = 0;
      vi.stubGlobal('fetch', vi.fn(async () => Response.json(responses[requests++ % responses.length])));
      const cachedTool = tools.find((candidate) => candidate.name === name)!;

      const first = await cachedTool.invoke(input);
      vi.advanceTimersByTime(minutes * MINUTE - 1);
      expect(await cachedTool.invoke(input)).toBe(first);
      expect(requests).toBe(responses.length);

      vi.advanceTimersByTime(1);
      expect(await cachedTool.invoke(input)).toBe(first);
      expect(requests).toBe(2 * responses.length);
    });

    it('caches no other tool', () => {
      const unchanged = tools.filter((candidate) => Object.values<unknown>(registeredTools).includes(candidate));
      const cachedNames = tools.filter((candidate) => !unchanged.includes(candidate)).map(({ name }) => name);

      expect(cachedNames.sort()).toEqual([
        'get_current_weather',
        'npm_package_info',
        'public_holidays',
        'tv_show_info',
      ]);
    });
  });

  it('keeps index.tools.ts exports alphabetized', async () => {
    const indexSource = await readFile(new URL('../tools/index.tools.ts', import.meta.url), 'utf8');
    const names = Array.from(
      indexSource.matchAll(/default as (\w+)/g),
      (match) => match[0].slice('default as '.length),
    );
    const sortedNames = [...names].sort((a, b) => a.localeCompare(b));
    const firstOutOfOrder = names.find((name, index) => name !== sortedNames[index]);

    expect(
      firstOutOfOrder,
      firstOutOfOrder ? `Export "${firstOutOfOrder}" is out of order in index.tools.ts.` : undefined,
    ).toBeUndefined();
  });

  it('includes an example in every tool field description', () => {
    for (const registeredTool of tools) {
      if (!(registeredTool.schema instanceof z.ZodObject)) {
        continue;
      }

      for (const [fieldName, field] of Object.entries(registeredTool.schema.shape)) {
        expect(
          field.description ?? '',
          `Tool "${registeredTool.name}" field "${fieldName}" must include an example.`,
        ).toMatch(/(?:e\.g\.|for example|example:)\s*\S/i);
      }
    }
  });

  it('rejects invalid names, short descriptions, and duplicates', () => {
    expect(() => validateTools([fakeTool('BadName', 'A sufficiently long description')])).toThrow(/snake_case/);
    expect(() => validateTools([fakeTool('valid_name', 'short')])).toThrow(/at least 20/);
    const duplicate = fakeTool('same_name', 'A sufficiently long description');
    expect(() => validateTools([duplicate, duplicate])).toThrow(/Duplicate/);
    const typedTools: StructuredToolInterface[] = [duplicate];
    expect(validateTools(typedTools)).toHaveLength(1);
  });

  it('requires every tool file to be registered under its file name', async () => {
    const toolsDirectory = fileURLToPath(new URL('../tools/', import.meta.url));
    const files = await readdir(toolsDirectory);
    const indexSource = await readFile(`${toolsDirectory}/index.tools.ts`, 'utf8');
    const unregistered = files
    .filter(
      (file) =>
        file.endsWith('.ts') &&
        !file.endsWith('.test.ts') &&
        file !== 'index.tools.ts' &&
        file !== 'sources.ts',
    )

      .filter((file) => {
        const name = file.slice(0, -3);
        return !indexSource.includes(`default as ${name} } from './${name}.js'`);
      });

    expect(unregistered, `Register these files in index.tools.ts: ${unregistered.join(', ')}`).toEqual([]);
  });
});
