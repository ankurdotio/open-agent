import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { translateMessage } from '../api/chats.ts';
import { TranslateMenu } from './TranslateMenu.tsx';

vi.mock('../api/chats.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../api/chats.ts')>(),
  translateMessage: vi.fn(),
}));

const messageProps = {
  conversationId: '507f1f77bcf86cd799439011',
  messageId: '507f1f77bcf86cd799439012',
};

describe('TranslateMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('shows a translation under the original and switches it off and on', async () => {
    const user = userEvent.setup();
    vi.mocked(translateMessage).mockResolvedValue('नमस्ते **दुनिया**');
    render(
      <>
        <p>Original answer</p>
        <TranslateMenu {...messageProps} />
      </>,
    );

    await user.selectOptions(screen.getByRole('combobox', { name: 'Translation language' }), 'hi');
    await user.click(screen.getByRole('button', { name: 'Translate' }));

    expect(await screen.findByText('दुनिया')).toBeInTheDocument();
    expect(screen.getByText('Original answer')).toBeInTheDocument();
    expect(screen.getByText('दुनिया').closest('[lang="hi"]')).toBeInTheDocument();
    expect(localStorage.getItem('quietchat.lastTranslationLanguage')).toBe('hi');

    await user.click(screen.getByRole('button', { name: 'Show original' }));
    expect(screen.queryByText('दुनिया')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show Hindi translation' }));
    expect(screen.getByText('दुनिया')).toBeInTheDocument();
  });

  it('uses cached translations without making a request', async () => {
    localStorage.setItem('quietchat.lastTranslationLanguage', 'ur');
    const user = userEvent.setup();
    render(<TranslateMenu {...messageProps} translations={{ ur: 'مرحبا' }} />);

    await user.click(screen.getByRole('button', { name: 'Show Urdu translation' }));

    expect(screen.getByText('مرحبا').closest('[lang="ur"][dir="rtl"]')).toBeInTheDocument();
    expect(translateMessage).not.toHaveBeenCalled();
  });

  it('shows an error and allows retry after a failed request', async () => {
    const user = userEvent.setup();
    vi.mocked(translateMessage).mockRejectedValueOnce(new Error('Unavailable'));
    render(<TranslateMenu {...messageProps} />);

    await user.click(screen.getByRole('button', { name: 'Translate' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not translate this answer. Please try again.',
    );
    expect(screen.getByRole('button', { name: 'Translate' })).toBeEnabled();
  });

  it('sends only one request for a rapid double click', async () => {
    let finish: (translation: string) => void = () => undefined;
    vi.mocked(translateMessage).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render(<TranslateMenu {...messageProps} />);

    const button = screen.getByRole('button', { name: 'Translate' });
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });

    expect(translateMessage).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('status')).toHaveTextContent('Translating…');
    finish('Hello');
  });
});
