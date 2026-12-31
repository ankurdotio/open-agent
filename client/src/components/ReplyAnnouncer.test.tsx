import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatPage } from '../pages/ChatPage.tsx';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';

// Fake logged-in user
vi.mock('../auth/AuthContext.tsx', () => ({
    useAuth: () => ({ user: { name: 'Student' }, logout: vi.fn() }),
}));

describe('reply announcements', () => {
    // We will use this to send messages from a fake server.
    let stream: ReadableStreamDefaultController<Uint8Array>;

    beforeEach(() => {
        Element.prototype.scrollIntoView = vi.fn(); // This does not happen in the test browser.
        vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
        const body = new ReadableStream<Uint8Array>({ start(c) { stream = c; } });
        vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
            if (init?.method === 'POST') return new Response(body);
            if (url === '/api/conversation') return Response.json({ success: true, data: { conversations: [] } });
            if (url === '/api/conversation/chat-1/messages') {
                return Response.json({ success: true, data: { messages: [{ id: 'm0', role: 'user', content: 'Hi' }, { id: 'm1', role: 'assistant', content: 'Old reply' }] } });
            }
            throw new Error(`Unexpected request: ${url}`);
        }));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });

    function renderChat(path = '/chats') {
        render(
            <MemoryRouter initialEntries={[path]}>
                <ThemeProvider>
                    <Routes>
                        <Route path="/chats" element={<ChatPage onChatActivityChange={vi.fn()} />} />
                        <Route path="/chats/:chatId" element={<ChatPage onChatActivityChange={vi.fn()} />} />
                    </Routes>
                </ThemeProvider>
            </MemoryRouter>,
        );
        return screen.getByTestId('reply-announcer');
    }

    async function sendMessage() {
        const user = userEvent.setup();
        await user.type(screen.getByRole('textbox', { name: /message/i }), 'Hello{Enter}');
    }

    async function emit(event: string, data: object) {
        await act(async () => {
            stream.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        });
    }

    it('announces the start and end of a reply, but not the streamed words', async () => {
        const region = renderChat();
        expect(region).toBeEmptyDOMElement();

        await sendMessage();
        expect(region).toHaveTextContent('QuietChat is replying');

        await emit('token', { text: 'Hi ' });
        expect(region).toHaveTextContent(/^QuietChat is replying$/);

        await emit('done', { messageId: 'm2', text: 'Hi there', toolsUsed: [] });
        await waitFor(() => expect(region).toHaveTextContent('Reply ready'));
    });

    it('announces the readable name of a tool when it starts', async () => {
        const region = renderChat();
        await sendMessage();

        await emit('tool', { name: 'current_time', status: 'started' });
        await waitFor(() => expect(region).toHaveTextContent('Using current time'));
    });

    it('leaves a failed reply to the existing alert', async () => {
        const region = renderChat();
        await sendMessage();

        await emit('error', { message: 'Something went wrong' });

        expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
        expect(region).toBeEmptyDOMElement();
    });

    it('announces nothing when an old chat is opened', async () => {
        const region = renderChat('/chats/chat-1');

        expect(await screen.findByText('Old reply')).toBeInTheDocument();
        expect(region).toBeEmptyDOMElement();
    });

    async function regenerateAnswer() {
        const region = renderChat('/chats/chat-1');
        await userEvent.setup().click(await screen.findByRole('button', { name: 'Regenerate answer' }));
        return region;
    }

    it('announces a regenerated answer', async () => {
        const region = await regenerateAnswer();
        expect(region).toHaveTextContent('QuietChat is replying');

        await emit('tool', { name: 'current_time', status: 'started' });
        await waitFor(() => expect(region).toHaveTextContent('Using current time'));

        await emit('done', { messageId: 'm2', text: 'New reply', toolsUsed: [] });
        await waitFor(() => expect(region).toHaveTextContent('Reply ready'));
    });

    it('leaves a failed regeneration to the existing alert', async () => {
        const region = await regenerateAnswer();

        await emit('error', { message: 'Something went wrong' });

        expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
        expect(region).toBeEmptyDOMElement();
    });
});
