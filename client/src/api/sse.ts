import type { TokenUsage, WebSource, ToolStep } from './chats.ts';

export type StreamEvent =
  | { type: 'conversation'; conversationId: string; title: string; userMessageId?: string }
  | { type: 'token'; text: string }
  | { type: 'tool'; id: string; name: string; status: 'started' | 'finished'; input?: string }
  | { type: 'sources'; sources: WebSource[] }
  | {
      type: 'done';
      messageId: string;
      userMessageId?: string;
      text: string;
      toolsUsed: string[];
      toolSteps?: ToolStep[];
      usage?: TokenUsage;
      sources?: WebSource[];
    }
  | { type: 'title'; conversationId: string; title: string }
  | { type: 'suggestions'; conversationId: string; messageId: string; suggestions: string[] }
  | { type: 'error'; message: string };

// The server names each event (`event: token`) and sends the rest of the fields as JSON data.
function parseEvent(block: string): StreamEvent | null {
  let name = '';
  const data: string[] = [];
  for (const line of block.replace(/\r/g, '').split('\n')) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trim());
  }
  if (data.length === 0) return null;
  const payload = JSON.parse(data.join('\n')) as Record<string, unknown>;
  return { ...payload, type: name || payload.type } as StreamEvent;
}

export async function* readSseStream(stream: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer = (buffer + decoder.decode(value, { stream: !done })).replace(/\r\n/g, '\n');
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        const event = parseEvent(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        if (event) yield event;
        boundary = buffer.indexOf('\n\n');
      }
      if (done) break;
    }
    const last = parseEvent(buffer);
    if (last) yield last;
  } finally {
    reader.releaseLock();
  }
}
