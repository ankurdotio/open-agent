import { describe, expect, it } from 'vitest';
import { parseChatGptExport } from './parseChatGptExport.ts';

describe('parseChatGptExport', () => {
  it('keeps the latest branch in order and skips non-text and unknown message types', () => {
    const source = JSON.stringify([
      {
        id: 'conversation-1',
        title: 'Branch test',
        create_time: 1_700_000_000,
        update_time: 1_700_000_003,
        current_node: 'unknown',
        mapping: {
          user: {
            parent: 'missingParent',
            message: {
              author: { role: 'user' },
              create_time: 1_700_000_001,
              content: { content_type: 'text', parts: ['Question'] },
            },
          },
          alternate: {
            parent: 'user',
            message: {
              author: { role: 'assistant' },
              content: { content_type: 'text', parts: ['Unseen branch'] },
            },
          },
          tool: {
            parent: 'assistant',
            message: {
              author: { role: 'assistant', name: 'python' },
              content: { content_type: 'text', parts: ['tool output'] },
            },
          },
          assistant: {
            parent: 'user',
            message: {
              author: { role: 'assistant' },
              create_time: 1_700_000_002,
              content: { content_type: 'multimodal_text', parts: ['Answer', { content_type: 'image' }] },
            },
          },
          system: {
            parent: 'tool',
            message: { author: { role: 'system' }, content: { content_type: 'text', parts: ['prompt'] } },
          },
          unknown: {
            parent: 'system',
            message: { author: { role: 'assistant' }, content: { content_type: 'future_type', parts: ['skip'] } },
          },
          missingParent: { parent: 'not-in-mapping', message: null },
        },
      },
      {
        id: 'conversation-loop',
        current_node: 'loop-a',
        mapping: {
          'loop-a': { parent: 'loop-b', message: null },
          'loop-b': {
            parent: 'loop-a',
            message: {
              author: { role: 'user' },
              content: { content_type: 'text', parts: ['Loop terminates'] },
            },
          },
        },
      },
    ]);

    const parsed = parseChatGptExport(source);

    expect(parsed[0]).toMatchObject({
      title: 'Branch test',
      createdAt: '2023-11-14T22:13:20.000Z',
      updatedAt: '2023-11-14T22:13:23.000Z',
      messages: [
        { role: 'user', content: 'Question', createdAt: '2023-11-14T22:13:21.000Z' },
        { role: 'assistant', content: 'Answer', createdAt: '2023-11-14T22:13:22.000Z' },
      ],
      skippedMessages: 3,
      skippedAttachments: 1,
    });
    expect(parsed[0]?.messages.map(({ content }) => content)).not.toContain('Unseen branch');
    expect(parsed[1]?.messages.map(({ content }) => content)).toEqual(['Loop terminates']);
  });

  it('reports malformed or unsupported export files clearly', () => {
    expect(() => parseChatGptExport('{')).toThrow(/valid JSON/);
    expect(() => parseChatGptExport('{}')).toThrow(/conversations\.json/);
    expect(() => parseChatGptExport('[{}]')).toThrow(/missing required export data/);
  });
});
