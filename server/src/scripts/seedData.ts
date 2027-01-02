import type { Types } from 'mongoose';
import type { ResponseStyle } from '../agent/responseStyles.js';

export interface SeedMessage {
  role: 'user' | 'assistant';
  content: string;
  toolsUsed?: string[];
  toolSteps?: Array<{ name: string; input: string }>;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    isEstimated?: boolean;
  };
}

export interface SeedChat {
  title: string;
  createdAt: Date;
  style?: ResponseStyle;
  messages: SeedMessage[];
}

const seedToday = new Date();
seedToday.setHours(12, 0, 0, 0);

const daysAgo = (days: number) => {
  const date = new Date(seedToday);
  date.setDate(date.getDate() - days);
  return date;
};

const longChatMessages: SeedMessage[] = Array.from({ length: 102 }, (_, index) => {
  const isUser = index % 2 === 0;

  return {
    role: isUser ? 'user' : 'assistant',
    content: isUser
      ? `Question ${index / 2 + 1}: explain this topic with a short example.`
      : `Answer ${Math.ceil(index / 2)}: here is a clear explanation and example.`,
    ...(isUser
      ? {}
      : {
          usage: {
            inputTokens: 120 + index,
            outputTokens: 45 + index,
            isEstimated: true,
          },
        }),
  };
});

longChatMessages[7] = {
  role: 'assistant',
  content: [
    '## Markdown and code example',
    '',
    'This response includes a **table**, a fenced code block, and a very long word:',
    '',
    'pneumonoultramicroscopicsilicovolcanoconiosis',
    '',
    '| Topic | Example |',
    '| --- | --- |',
    '| Greeting | नमस्ते |',
    '',
    '```ts',
    'const greeting = "नमस्ते";',
    'console.log(greeting);',
    '```',
  ].join('\n'),
  toolsUsed: ['calculator'],
  toolSteps: [{ name: 'calculator', input: '12 * 8' }],
  usage: { inputTokens: 420, outputTokens: 180 },
};

export const demoChats: SeedChat[] = [
  { title: 'A long conversation about learning', createdAt: daysAgo(0), messages: longChatMessages },
  {
    title: 'Markdown, tables, and code',
    createdAt: daysAgo(2),
    messages: [
      { role: 'user', content: 'Show a small table and code example.' },
      {
        role: 'assistant',
        content: '| Name | Value |\n| --- | --- |\n| Demo | 42 |\n\n```ts\nconst answer = 42;\n```',
        usage: { inputTokens: 80, outputTokens: 36 },
      },
    ],
  },
  {
    title: 'Hindi practice',
    createdAt: daysAgo(4),
    messages: [
      { role: 'user', content: 'मुझे हिंदी में नमस्ते कहो।' },
      { role: 'assistant', content: 'नमस्ते! आपका दिन शुभ हो।' },
    ],
  },
  {
    title: 'Using a tool',
    createdAt: daysAgo(6),
    messages: [
      { role: 'user', content: 'What is 144 divided by 12?' },
      {
        role: 'assistant',
        content: '144 divided by 12 is 12.',
        toolsUsed: ['calculator'],
        toolSteps: [{ name: 'calculator', input: '144 / 12' }],
        usage: { inputTokens: 50, outputTokens: 20 },
      },
    ],
  },
  {
    title: 'Planning a weekend',
    createdAt: daysAgo(8),
    messages: [
      { role: 'user', content: 'Help me make a simple weekend plan.' },
      { role: 'assistant', content: 'Saturday: rest and read. Sunday: take a walk and prepare for the week.' },
    ],
  },
  {
    title: 'A quick writing exercise',
    createdAt: daysAgo(10),
    messages: [
      { role: 'user', content: 'Give me a prompt for a short story.' },
      { role: 'assistant', content: 'Write about a key that opens a door only during a rainstorm.' },
    ],
  },
  {
    title: 'Understanding TypeScript',
    createdAt: daysAgo(12),
    messages: [
      { role: 'user', content: 'What is a TypeScript interface?' },
      { role: 'assistant', content: 'An interface describes the shape of an object and helps TypeScript check how it is used.' },
    ],
  },
  {
    title: 'A recipe idea',
    createdAt: daysAgo(14),
    messages: [
      { role: 'user', content: 'Suggest an easy lunch.' },
      { role: 'assistant', content: 'Try a vegetable rice bowl with a fried egg and a little soy sauce.' },
    ],
  },
  {
    title: 'Book recommendations',
    createdAt: daysAgo(16),
    messages: [
      { role: 'user', content: 'Recommend a thoughtful science-fiction book.' },
      { role: 'assistant', content: 'You might enjoy a character-focused science-fiction novel such as The Left Hand of Darkness.' },
    ],
  },
  {
    title: 'Explain a math idea',
    createdAt: daysAgo(18),
    messages: [
      { role: 'user', content: 'Explain what a percentage means.' },
      { role: 'assistant', content: 'A percentage is a number out of 100. For example, 25% means 25 out of every 100.' },
    ],
  },
  {
    title: 'Travel checklist',
    createdAt: daysAgo(20),
    messages: [
      { role: 'user', content: 'What should I pack for a day trip?' },
      { role: 'assistant', content: 'Bring water, snacks, a charged phone, weather-appropriate clothes, and any tickets you need.' },
    ],
  },
  {
    title: 'CSS layout question',
    createdAt: daysAgo(22),
    messages: [
      { role: 'user', content: 'When should I use CSS grid?' },
      { role: 'assistant', content: 'Grid is useful when you need to lay out items in both rows and columns.' },
    ],
  },
  {
    title: 'Notes on focus',
    createdAt: daysAgo(24),
    messages: [
      { role: 'user', content: 'How can I focus for 30 minutes?' },
      { role: 'assistant', content: 'Choose one small task, silence notifications, and take a short break when the timer ends.' },
    ],
  },
  {
    title: 'A science question',
    createdAt: daysAgo(26),
    messages: [
      { role: 'user', content: 'Why does the Moon look bright?' },
      { role: 'assistant', content: 'The Moon reflects sunlight. It does not make its own visible light.' },
    ],
  },
  {
    title: 'Improve this sentence',
    createdAt: daysAgo(28),
    messages: [
      { role: 'user', content: 'Improve: “The app is good and works well.”' },
      { role: 'assistant', content: 'The app feels reliable and is easy to use.' },
    ],
  },
  {
    title: 'JavaScript arrays',
    createdAt: daysAgo(30),
    messages: [
      { role: 'user', content: 'How do I get the first item in an array?' },
      { role: 'assistant', content: 'Use index zero: `const firstItem = items[0];`.' },
    ],
  },
  {
    title: 'A small daily goal',
    createdAt: daysAgo(32),
    messages: [
      { role: 'user', content: 'Help me pick a small daily goal.' },
      { role: 'assistant', content: 'Spend ten minutes reviewing one thing you learned yesterday.' },
    ],
  },
  {
    title: 'Writing a clear email',
    createdAt: daysAgo(34),
    messages: [
      { role: 'user', content: 'What makes an email easy to read?' },
      { role: 'assistant', content: 'Use a clear subject, short paragraphs, and a direct request or next step.' },
    ],
  },
  {
    title: 'Understanding APIs',
    createdAt: daysAgo(36),
    messages: [
      { role: 'user', content: 'What is an API?' },
      { role: 'assistant', content: 'An API is a defined way for one piece of software to request data or actions from another.' },
    ],
  },
  {
    title: 'A nature observation',
    createdAt: daysAgo(40),
    messages: [
      { role: 'user', content: 'Give me an idea for a nature journal entry.' },
      { role: 'assistant', content: 'Note the weather, one sound you hear, and a small detail you have not noticed before.' },
    ],
  },
  {
    title: 'Study plan',
    createdAt: daysAgo(44),
    messages: [
      { role: 'user', content: 'Help me plan a short study session.' },
      { role: 'assistant', content: 'Review notes for 15 minutes, solve two practice questions, then write down one question to revisit.' },
    ],
  },
  {
    title: 'Choosing a project name',
    createdAt: daysAgo(48),
    messages: [
      { role: 'user', content: 'Suggest a name for a small reading tracker.' },
      { role: 'assistant', content: 'PagePath is short and hints at tracking progress through books.' },
    ],
  },
  {
    title: 'What is a database index?',
    createdAt: daysAgo(52),
    messages: [
      { role: 'user', content: 'Explain a database index simply.' },
      { role: 'assistant', content: 'An index helps a database find matching records faster, similar to an index in a book.' },
    ],
  },
  {
    title: 'A reflection',
    createdAt: daysAgo(56),
    messages: [
      { role: 'user', content: 'Give me a prompt for reflecting on the week.' },
      { role: 'assistant', content: 'What felt easier this week than it did last week, and why?' },
    ],
  },
  {
    title: 'Starting a new idea',
    createdAt: daysAgo(59),
    messages: [
      { role: 'user', content: 'How do I start a personal project?' },
      { role: 'assistant', content: 'Write down the smallest useful version, then build only that first.' },
    ],
  },
];

export function withTimestamps<T>(
  records: T[],
  userId: Types.ObjectId,
  createdAt: Date,
  chatId?: Types.ObjectId,
) {
  return records.map((record) => ({
    ...record,
    userId,
    ...(chatId ? { chatId } : {}),
    createdAt,
    updatedAt: createdAt,
  }));
}