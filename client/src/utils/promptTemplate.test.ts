import { describe, expect, it } from 'vitest';
import { fillPromptTemplate, promptBlanks } from './promptTemplate.ts';

describe('promptBlanks', () => {
  it('returns each different blank once, in order', () => {
    expect(promptBlanks('Explain {{topic}} for {{level}}. Again {{topic}}.')).toEqual(['topic', 'level']);
  });

  it('trims blank names and ignores empty blanks', () => {
    expect(promptBlanks('Hi {{ name }} {{}} {{ }}')).toEqual(['name']);
  });

  it('returns no blanks for plain text', () => {
    expect(promptBlanks('Review this code')).toEqual([]);
  });
});

describe('fillPromptTemplate', () => {
  it('fills every occurrence of a blank', () => {
    expect(fillPromptTemplate('{{topic}} and {{topic}}', { topic: 'gravity' })).toBe('gravity and gravity');
  });

  it('inserts a value containing blanks as plain text', () => {
    expect(fillPromptTemplate('Explain {{topic}}', { topic: '{{level}} basics', level: 'new' })).toBe(
      'Explain {{level}} basics',
    );
  });

  it('does not treat dollar patterns in values specially', () => {
    expect(fillPromptTemplate('Cost {{amount}}', { amount: '$& $1' })).toBe('Cost $& $1');
  });

  it('leaves blanks without a value exactly as written', () => {
    expect(fillPromptTemplate('Hi {{ name }}', {})).toBe('Hi {{ name }}');
  });
});
