import type { Response } from 'express';
import type { AgentReplyEvent } from '../agent/streamAgentReply.js';
import type { TokenUsage, WebSource, ToolStep } from '../models/message.model.js';

type SseEvent =
  | Exclude<AgentReplyEvent, { type: 'done' }>
  | {
      type: 'done';
      messageId: string;
      userMessageId?: string;
      text: string;
      toolsUsed: string[];
      toolSteps: ToolStep[];
      usage?: TokenUsage;
      sources?: WebSource[];
    }
  | { type: 'conversation'; conversationId: string; title: string; userMessageId?: string }
  | { type: 'sources'; sources: WebSource[] }
  | { type: 'title'; conversationId: string; title: string }
  | { type: 'suggestions'; conversationId: string; messageId: string; suggestions: string[] }
  | { type: 'error'; message: string };

/** Writes one named server-sent event and its JSON payload. */
export function writeSseEvent(res: Response, event: SseEvent): void {
  const { type, ...data } = event;
  res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** Starts 15-second keepalive comments and returns a timer cleanup function. */
export function startSsePing(res: Response): () => void {
  const timer = setInterval(() => {
    if (!res.destroyed && !res.writableEnded) res.write(': ping\n\n');
  }, 15_000);
  return () => clearInterval(timer);
}
