import { describe, expect, it } from 'vitest';
import {
  MAX_TOOL_STEP_INPUT_LENGTH,
  MAX_TOOL_STEP_VALUE_LENGTH,
  summarizeToolInput,
} from './toolSteps.js';

describe('summarizeToolInput', () => {
  it('formats allowlisted primitive fields in order', () => {
    expect(summarizeToolInput('unit_converter', { value: 5, from: 'km', to: 'mi' }))
      .toBe('value: 5, from: km, to: mi');
    expect(summarizeToolInput('hacker_news_top_stories', { limit: 3 })).toBe('limit: 3');
    expect(summarizeToolInput('get_current_weather', { place: '  Pune\n\tIndia  ' })).toBe('place: Pune India');
  });

  it('omits unknown tools, tools without arguments, and fields outside the allowlist', () => {
    expect(summarizeToolInput('safe_joke', {})).toBe('');
    expect(summarizeToolInput('not_a_tool', { query: 'hello' })).toBe('');
    expect(summarizeToolInput('calculator', { expression: '1 + 1', apiKey: 'secret', extra: 'hidden' }))
      .toBe('expression: 1 + 1');
  });

  it('drops nested values and non-primitive or non-finite arguments', () => {
    expect(summarizeToolInput('calculator', {
      expression: { nested: '1 + 1' },
      apiKey: ['sk-secret'],
    })).toBe('');
    expect(summarizeToolInput('unit_converter', {
      value: Number.POSITIVE_INFINITY,
      from: 'km',
      to: null,
    })).toBe('from: km');
    expect(summarizeToolInput('calculator', null)).toBe('');
    expect(summarizeToolInput('calculator', 'expression: 1 + 1')).toBe('');
    expect(summarizeToolInput('calculator', ['expression'])).toBe('');
  });

  it('caps each value at 200 characters', () => {
    const longPlace = 'a'.repeat(MAX_TOOL_STEP_VALUE_LENGTH + 50);
    const summary = summarizeToolInput('get_current_weather', { place: longPlace });
    expect(summary).toBe(`place: ${'a'.repeat(MAX_TOOL_STEP_VALUE_LENGTH)}`);
  });

  it('caps the combined step payload', () => {
    const summary = summarizeToolInput('loan_emi', {
      principal: 'a'.repeat(MAX_TOOL_STEP_VALUE_LENGTH),
      annualRatePercent: 'b'.repeat(MAX_TOOL_STEP_VALUE_LENGTH),
      months: 'c'.repeat(MAX_TOOL_STEP_VALUE_LENGTH),
    });
    expect(summary.length).toBeLessThanOrEqual(MAX_TOOL_STEP_INPUT_LENGTH);
    expect(summary).toContain(`principal: ${'a'.repeat(MAX_TOOL_STEP_VALUE_LENGTH)}`);
    expect(summary).toContain(`annualRatePercent: ${'b'.repeat(MAX_TOOL_STEP_VALUE_LENGTH)}`);
    expect(summary).not.toContain('months');
  });

  it('ignores unknown tool names that match Object prototype properties', () => {
    expect(summarizeToolInput('constructor', { query: 'hello' })).toBe('');
    expect(summarizeToolInput('hasOwnProperty', { query: 'hello' })).toBe('');
    expect(summarizeToolInput('__proto__', { query: 'hello' })).toBe('');
  });

  it('redacts credential-like values', () => {
    expect(summarizeToolInput('calculator', { expression: 'Bearer abc.def.ghi' })).toBe('expression: [redacted]');
    expect(summarizeToolInput('calculator', { expression: 'token=abc123' })).toBe('expression: [redacted]');
    expect(summarizeToolInput('book_search', { query: 'sk-1234567890abcdefghijklmnop' })).toBe('query: [redacted]');
  });

  it('redacts transient attachment text and excerpts from summaries', () => {
    const attachment = 'Quarterly report\nRevenue is 42 million and launch code is ALPHA-7.';

    expect(summarizeToolInput('book_search', { query: attachment }, attachment))
      .toBe('query: [redacted]');
    expect(summarizeToolInput('book_search', { query: 'Revenue is 42 million' }, attachment))
      .toBe('query: [redacted]');
    expect(summarizeToolInput('calculator', { expression: 'Quarterly\nreport Revenue' }, attachment))
      .toBe('expression: [redacted]');
    expect(summarizeToolInput('calculator', { expression: '1 + 1' }, attachment))
      .toBe('expression: 1 + 1');
    expect(summarizeToolInput('unit_converter', { value: 42, from: 'km', to: 'mi' }, attachment))
      .toBe('value: 42, from: km, to: mi');
    expect(summarizeToolInput('calculator', { expression: '1234567890123456 + 1' }, '1234567890123456'))
      .toBe('expression: [redacted]');
  });

  it('redacts short attachment tokens and short excerpts', () => {
    const attachment = 'Internal note: use swordfish for the portal.';

    expect(summarizeToolInput('dictionary_lookup', { word: 'Swordfish' }, attachment))
      .toBe('word: [redacted]');
    expect(summarizeToolInput('book_search', { query: 'swordfish portal' }, attachment))
      .toBe('query: [redacted]');
    expect(summarizeToolInput('book_search', { query: 'Internal note' }, attachment))
      .toBe('query: [redacted]');
  });
});
