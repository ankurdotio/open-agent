import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';
import { ChatPage } from './ChatPage.tsx';

vi.mock('../auth/AuthContext.tsx', () => ({
    useAuth: () => ({ user: { name: 'Student' }, logout: vi.fn() }),
}));

function Path() {
    return <output data-testid="path">{useLocation().pathname}</output>;
}

describe('deleting a chat', () => {
    let deleteStatus = 200;

    beforeEach(() => {
        deleteStatus = 200;
        vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
        vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
            if (init?.method === 'DELETE') {
                return Response.json({ success: deleteStatus === 200, data: {} }, { status: deleteStatus });
            }
            if (url === '/api/conversation') {
                return Response.json({ success: true, data: { conversations: [{ id: 'chat-1', title: 'Trip plan' }] } });
            }
            if (url === '/api/conversation/chat-1/messages') {
                return Response.json({ success: true, data: { messages: [] } });
            }
            // Anything else, such as reloading the deleted chat, is not found.
            return Response.json({ success: false }, { status: 404 });
        }));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    async function openDeleteConfirmation() {
        const user = userEvent.setup();
        render(
            <MemoryRouter initialEntries={['/chats/chat-1']}>
                <ThemeProvider>
                    <Routes>
                        <Route path="/chats" element={<ChatPage />} />
                        <Route path="/chats/:chatId" element={<ChatPage />} />
                    </Routes>
                    <Path />
                </ThemeProvider>
            </MemoryRouter>,
        );
        await user.click(await screen.findByRole('button', { name: 'Delete Trip plan' }));
        return user;
    }

    const deleteRequests = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'DELETE');

    it('keeps the chat when the confirmation is cancelled', async () => {
        const user = await openDeleteConfirmation();
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(screen.getByRole('link', { name: 'Trip plan' })).toBeInTheDocument();
        expect(deleteRequests()).toHaveLength(0);
    });

    it.each([200, 404])('removes the open chat and leaves it after status %i', async (status) => {
        deleteStatus = status;
        const user = await openDeleteConfirmation();
        await user.click(screen.getByRole('button', { name: 'Delete' }));
        await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/chats$/));
        expect(screen.queryByRole('link', { name: 'Trip plan' })).not.toBeInTheDocument();
    });

    it('keeps the chat and shows an error when deleting fails', async () => {
        deleteStatus = 500;
        const user = await openDeleteConfirmation();
        await user.click(screen.getByRole('button', { name: 'Delete' }));
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(screen.getByTestId('path')).toHaveTextContent('/chats/chat-1');
    });
});