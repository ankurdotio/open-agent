import { describe, expect, it, vi } from 'vitest';
import { AIMessage } from '@langchain/core/messages';
import { buildFollowUpAgent, cleanSuggestions, followUpContext, generateFollowUps } from './followUpAgent.js';
import { ScriptedModel } from '../test/scriptedModel.js';

function followUpsFrom(reply: string, signal?: AbortSignal) {
  return generateFollowUps(buildFollowUpAgent(new ScriptedModel([new AIMessage(reply)])), 'Plan my Kyoto trip', 'Visit temples.', signal);
}

describe('generateFollowUps', () => {
  it('returns up to three trimmed questions without numbering or quotes', async () => {
    const reply = '1. "Which temples open early?"\n- What should I pack?  \n\n* How do trains work?\nWhat about food?';

    await expect(followUpsFrom(reply)).resolves.toEqual([
      'Which temples open early?',
      'What should I pack?',
      'How do trains work?',
    ]);
  });

  it('sends only the clipped question and answer to the model', async () => {
    const model = new ScriptedModel([new AIMessage('What next?')]);
    const spy = vi.spyOn(model, '_generate');

    await generateFollowUps(buildFollowUpAgent(model), 'q'.repeat(900), 'a'.repeat(5_000));

    const sent = spy.mock.calls[0][0].at(-1)?.content;
    expect(sent).toBe(`User: ${'q'.repeat(500)}…\nAssistant: ${'a'.repeat(2_000)}…`);
  });

  it('throws when the output has no usable questions', async () => {
    await expect(followUpsFrom('Sure! Here are some ideas.')).rejects.toThrow('no usable questions');
    await expect(followUpsFrom(`${'Is this far too long '.repeat(5)}?`)).rejects.toThrow('no usable questions');
    await expect(followUpsFrom('   ')).rejects.toThrow('no usable questions');
  });

  it('rejects when the model does not answer before the timeout', async () => {
    const model = new ScriptedModel([]);
    vi.spyOn(model, '_generate').mockImplementation(() => new Promise(() => undefined));

    await expect(generateFollowUps(buildFollowUpAgent(model), 'Hi', 'Hello', AbortSignal.timeout(20))).rejects.toThrow();
  });
});

describe('cleanSuggestions', () => {
  it('drops duplicates and questions of 80 characters or more', () => {
    const long = `${'a'.repeat(79)}?`;
    expect(cleanSuggestions(`Why?\nwhy?\n${long}\nHow?`)).toEqual(['Why?', 'How?']);
  });
});

describe('followUpContext', () => {
  it('keeps short text unchanged', () => {
    expect(followUpContext(' Hi ', 'Hello')).toBe('User: Hi\nAssistant: Hello');
  });
});
