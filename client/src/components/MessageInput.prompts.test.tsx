import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type FormEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { SavedPrompt } from '../api/prompts.ts';
import { MessageInput } from './MessageInput.tsx';

const prompts: SavedPrompt[] = [
  {
    id: '1',
    name: 'review',
    text: 'Review this code for bugs',
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
  },
  {
    id: '2',
    name: 'explain',
    text: 'Explain {{topic}} for {{level}}. Repeat {{topic}}.',
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
  },
  {
    id: '3',
    name: 'rewrite',
    text: 'Rewrite this clearly',
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
  },
];

function renderComposer() {
  const onSubmit = vi.fn((event: FormEvent<HTMLFormElement>) => event.preventDefault());
  function Composer() {
    const [value, setValue] = useState('');
    return (
      <MessageInput
        value={value}
        busy={false}
        savedPrompts={prompts}
        onChange={setValue}
        onSubmit={onSubmit}
      />
    );
  }
  render(<Composer />);
  return { onSubmit };
}

describe('MessageInput saved prompts', () => {
  it('opens a filtering combobox menu on slash and inserts with Enter without sending', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderComposer();

    await user.click(screen.getByRole('textbox', { name: 'Message' }));
    await user.keyboard('/');
    const combobox = screen.getByRole('combobox', { name: 'Message' });
    expect(combobox).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('listbox', { name: 'Saved prompts' })).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(3);

    await user.keyboard('rev');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option')).toHaveTextContent('/review');
    expect(combobox).toHaveAttribute('aria-activedescendant', expect.stringContaining('option-1'));

    await user.keyboard('{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Review this code for bugs');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('moves with arrow keys and inserts with Tab', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderComposer();

    await user.click(screen.getByRole('textbox', { name: 'Message' }));
    await user.keyboard('/re');
    expect(screen.getAllByRole('option')).toHaveLength(2);
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: /rewrite/i })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: /review/i })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowUp}{Tab}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Rewrite this clearly');
  });

  it('Escape closes the menu and keeps the text, then Enter can send', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderComposer();

    await user.click(screen.getByRole('textbox', { name: 'Message' }));
    await user.keyboard('/review{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('/review');

    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('does not open for a slash later in the text', async () => {
    const user = userEvent.setup();
    renderComposer();

    await user.click(screen.getByRole('textbox', { name: 'Message' }));
    await user.keyboard('and/or');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('asks for each different blank and inserts the filled result without sending', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderComposer();

    await user.click(screen.getByRole('textbox', { name: 'Message' }));
    await user.keyboard('/explain{Enter}');
    expect(screen.getByLabelText('topic')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('topic'), {
      target: { value: '{{level}} basics' },
    });
    await user.type(screen.getByLabelText('level'), 'a beginner');
    await user.click(screen.getByRole('button', { name: 'Insert prompt' }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
      'Explain {{level}} basics for a beginner. Repeat {{level}} basics.',
    );
  });

  it('Enter does not send while the menu is open with no match', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderComposer();

    await user.click(screen.getByRole('textbox', { name: 'Message' }));
    await user.keyboard('/zzz');
    expect(screen.getByText(/No saved prompts match/)).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('combobox', { name: 'Message' })).toHaveValue('/zzz');
  });
});
