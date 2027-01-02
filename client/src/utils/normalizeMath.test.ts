import { describe, expect, it } from 'vitest';
import { normalizeMath } from './normalizeMath.ts';

describe('normalizeMath', () => {
  it('converts inline LaTeX delimiters', () => {
    expect(normalizeMath('Formula: \\(x + y\\)')).toBe('Formula: $$x + y$$');
  });

  it('converts block LaTeX delimiters', () => {
    expect(normalizeMath('\\[x + y = z\\]')).toBe('\n$$\nx + y = z\n$$\n');
  });

  it('preserves money values', () => {
    expect(normalizeMath('It costs $5 and $10.')).toBe('It costs $5 and $10.');
  });

  it('preserves inline code', () => {
    expect(normalizeMath('Use `\\(x + y\\)` here.')).toBe('Use `\\(x + y\\)` here.');
  });

  it('preserves delimiters inside multi-backtick inline code', () => {
    expect(normalizeMath('Use ``\\(x + y\\)`` here.')).toBe('Use ``\\(x + y\\)`` here.');
  });

  it('preserves fenced code blocks', () => {
    const content = '```js\nconst x = "\\\\(a\\\\)";\n```';
    expect(normalizeMath(content)).toBe(content);
  });

  it('preserves unmatched delimiters', () => {
    expect(normalizeMath('Formula: \\(x + y')).toBe('Formula: \\(x + y');
  });
});
