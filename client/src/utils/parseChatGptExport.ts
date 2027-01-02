export type ImportedMessage = {
  role: 'user' | 'assistant';
  content: string;
  createdAt: string | null;
};

export type ImportedConversation = {
  id: string;
  title: string;
  createdAt: string | null;
  updatedAt: string | null;
  messages: ImportedMessage[];
  skippedMessages: number;
  skippedAttachments: number;
};

type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toIsoDate(value: unknown): string | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const milliseconds = typeof value === 'number' && Math.abs(value) < 1_000_000_000_000
    ? value * 1000
    : value;
  const date = new Date(milliseconds);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isToolMessage(message: RecordValue): boolean {
  const author = isRecord(message.author) ? message.author : {};
  const metadata = isRecord(message.metadata) ? message.metadata : {};
  const name = author.name;
  const recipient = message.recipient;
  return (typeof name === 'string' && name.length > 0)
    || (typeof recipient === 'string' && recipient.length > 0 && recipient !== 'all')
    || metadata.message_type === 'tool';
}

function isAttachment(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const type = [value.content_type, value.type, value.asset_pointer]
    .filter((item): item is string => typeof item === 'string')
    .join(' ')
    .toLowerCase();
  return /image|file|audio|video|asset/.test(type);
}

function getText(content: unknown): { text: string; attachments: number } | null {
  if (!isRecord(content)) return null;
  const contentType = content.content_type;
  if (contentType !== 'text' && contentType !== 'multimodal_text') return null;

  const parts = Array.isArray(content.parts)
    ? content.parts
    : typeof content.text === 'string'
      ? [content.text]
      : [];
  const text: string[] = [];
  let attachments = 0;

  for (const part of parts) {
    if (typeof part === 'string') {
      text.push(part);
    } else if (isAttachment(part)) {
      attachments += 1;
    }
  }

  return { text: text.join(''), attachments };
}

/**
 * Reads ChatGPT's conversations.json export without mutating its input.
 * Only the current-node ancestry is followed, so sibling branches are excluded.
 */
export function parseChatGptExport(source: string): ImportedConversation[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source) as unknown;
  } catch {
    throw new Error('This file is not valid JSON. Choose a ChatGPT conversations.json export.');
  }

  if (!Array.isArray(parsed)) {
    throw new Error('This file is not a ChatGPT conversations.json export.');
  }

  return parsed.map((entry, conversationIndex) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !isRecord(entry.mapping)) {
      throw new Error(`Conversation ${conversationIndex + 1} is missing required export data.`);
    }

    const mapping = entry.mapping;
    const chain: RecordValue[] = [];
    const visited = new Set<string>();
    let nodeId = typeof entry.current_node === 'string' ? entry.current_node : '';

    while (nodeId && !visited.has(nodeId)) {
      visited.add(nodeId);
      const node = mapping[nodeId];
      if (!isRecord(node)) break;
      chain.push(node);
      nodeId = typeof node.parent === 'string' ? node.parent : '';
    }
    chain.reverse();

    const createdAt = toIsoDate(entry.create_time);
    const messages: ImportedMessage[] = [];
    let skippedMessages = 0;
    let skippedAttachments = 0;

    for (const node of chain) {
      if (!isRecord(node.message)) continue;
      const message = node.message;
      const author = isRecord(message.author) ? message.author : {};
      const role = author.role;
      if (role !== 'user' && role !== 'assistant' || isToolMessage(message)) {
        skippedMessages += 1;
        continue;
      }

      const extracted = getText(message.content);
      if (!extracted) {
        skippedMessages += 1;
        if (isRecord(message.content) && isAttachment(message.content)) skippedAttachments += 1;
        continue;
      }

      skippedAttachments += extracted.attachments;
      if (extracted.text.length > 0) {
        messages.push({
          role,
          content: extracted.text,
          createdAt: toIsoDate(message.create_time) ?? createdAt,
        });
      }
    }

    return {
      id: entry.id,
      title: typeof entry.title === 'string' && entry.title.trim()
        ? entry.title.trim().slice(0, 80)
        : 'Untitled conversation',
      createdAt: createdAt ?? messages.find((message) => message.createdAt)?.createdAt ?? null,
      updatedAt: toIsoDate(entry.update_time)
        ?? messages[messages.length - 1]?.createdAt
        ?? createdAt,
      messages,
      skippedMessages,
      skippedAttachments,
    };
  });
}
