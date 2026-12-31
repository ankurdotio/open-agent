import { describe, expect, it } from 'vitest';
import { questionTitle, questionTitleFallback } from './questionTitle.ts';

describe('questionTitle', () => {
  it('keeps a normal question', () => {
    expect(questionTitle('What time is it in Tokyo?')).toBe('What time is it in Tokyo?');
  });

  it('truncates a long question', () => {
    const title = questionTitle('What are the best quiet places to visit in Kyoto for a calm weekend trip?');
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title.endsWith('…')).toBe(true);
  });

  it('normalizes multiple spaces', () => {
    expect(questionTitle('  Plan   a  calm    workday  ')).toBe('Plan a calm workday');
  });

  it('normalizes multiline questions', () => {
    expect(questionTitle('What should\nI pack\tfor Kyoto?')).toBe('What should I pack for Kyoto?');
  });

  it('handles empty input', () => {
    expect(questionTitle('   \n\t ')).toBe('');
  });

  it('does not split Unicode characters', () => {
    expect(questionTitle('🎉 日本語の質問を教えてください')).toBe('🎉 日本語の質問を教えてください');
  });

  it('uses the truncation boundary correctly', () => {
    expect(Array.from(questionTitle('a'.repeat(60))).length).toBe(60);
    expect(Array.from(questionTitle('a'.repeat(61))).length).toBe(60);
    expect(questionTitle('a'.repeat(61))).toBe(`${'a'.repeat(59)}…`);
  });

  it('does not truncate between grapheme clusters', () => {
    const title = questionTitle(`${'👨‍👩‍👧‍👦'.repeat(100)} end`);
    expect(title.endsWith('…')).toBe(true);
    expect(title).not.toContain('\uFFFD');
  });

  it('fallback keeps joined emoji intact at the boundary', () => {
    const title = questionTitleFallback(`${'👨‍👩‍👧‍👦'.repeat(100)} end`);
    expect(title.endsWith('…')).toBe(true);
    expect(title).not.toContain('\uFFFD');
  });

  it('fallback keeps combining sequences intact at the boundary', () => {
    const title = questionTitleFallback(`${'e\u0301'.repeat(100)} end`);
    expect(title.endsWith('…')).toBe(true);
    expect(title).not.toMatch(/e…/u);
  });
});
