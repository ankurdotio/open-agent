import { describe, expect, it } from 'vitest';
import {
  buildQuotedMessage,
  MAX_QUOTE_LENGTH,
  truncateQuote,
} from './quoteMessage.ts';

describe('quote message utilities', () => {
  it('formats a quote and message as Markdown', () => {
    expect(buildQuotedMessage('This is a quote', 'Explain it')).toBe(
      '> This is a quote\n\nExplain it',
    );
  });

  it('prefixes every line of a multiline quote', () => {
    expect(buildQuotedMessage('First line\nSecond line', 'Why?')).toBe(
      '> First line\n> Second line\n\nWhy?',
    );
  });

  it('normalizes Windows line endings in the quote', () => {
    expect(buildQuotedMessage('First line\r\nSecond line', 'Why?')).toBe(
      '> First line\n> Second line\n\nWhy?',
    );
  });

  it('returns the message unchanged when there is no quote', () => {
    expect(buildQuotedMessage('', 'Hello')).toBe('Hello');
  });

  it('truncates the quote to 1,000 characters before formatting', () => {
    const quote = 'x'.repeat(MAX_QUOTE_LENGTH + 1);

    expect(truncateQuote(quote)).toBe('x'.repeat(MAX_QUOTE_LENGTH));
    expect(buildQuotedMessage(quote, 'Explain')).toBe(
      `> ${'x'.repeat(MAX_QUOTE_LENGTH)}\n\nExplain`,
    );
  });
});
