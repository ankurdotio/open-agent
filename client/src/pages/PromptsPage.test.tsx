import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrompt, deletePrompt, listPrompts, updatePrompt, type SavedPrompt } from '../api/prompts.ts';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';
import { PromptsPage } from './PromptsPage.tsx';

vi.mock('../api/prompts.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api/prompts.ts')>();
  return {
    ...original,
    listPrompts: vi.fn(),
    createPrompt: vi.fn(),
    updatePrompt: vi.fn(),
    deletePrompt: vi.fn(),
  };
});

const review: SavedPrompt = {
  id: '1',
  name: 'review',
  text: 'Review this code',
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
};

function renderPage() {
  return render(
    <ThemeProvider>
      <MemoryRouter>
        <PromptsPage />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

describe('PromptsPage', () => {
  beforeEach(() => {
    vi.mocked(listPrompts).mockReset().mockResolvedValue([review]);
    vi.mocked(createPrompt).mockReset();
    vi.mocked(updatePrompt).mockReset();
    vi.mocked(deletePrompt).mockReset().mockResolvedValue(undefined);
  });

  it('lists prompts and creates a new one', async () => {
    const user = userEvent.setup();
    vi.mocked(createPrompt).mockResolvedValue({
      ...review,
      id: '2',
      name: 'explain',
      text: 'Explain {{topic}}',
    });
    renderPage();

    expect(await screen.findByText('/review')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Name'), 'explain');
    fireEvent.change(screen.getByLabelText('Prompt text'), {
      target: { value: 'Explain {{topic}}' },
    });
    await user.click(screen.getByRole('button', { name: 'Save prompt' }));

    await waitFor(() => expect(createPrompt).toHaveBeenCalledWith('explain', 'Explain {{topic}}'));
    expect(await screen.findByText('/explain')).toBeInTheDocument();
  });

  it('edits a prompt', async () => {
    const user = userEvent.setup();
    vi.mocked(updatePrompt).mockResolvedValue({ ...review, text: 'Review carefully' });
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Edit /review' }));
    expect(screen.getByLabelText('Name')).toHaveValue('review');
    await user.clear(screen.getByLabelText('Prompt text'));
    await user.type(screen.getByLabelText('Prompt text'), 'Review carefully');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updatePrompt).toHaveBeenCalledWith('1', 'review', 'Review carefully'));
    expect(await screen.findByText('Review carefully')).toBeInTheDocument();
  });

  it('asks before deleting and keeps the prompt when cancelled', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Delete /review' }));
    expect(screen.getByText('Delete /review?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(deletePrompt).not.toHaveBeenCalled();
    expect(screen.getByText('/review')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete /review' }));
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(deletePrompt).toHaveBeenCalledWith('1'));
    await waitFor(() => expect(screen.queryByText('/review')).not.toBeInTheDocument());
  });

  it('rejects an invalid name before calling the API', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByText('/review');
    await user.type(screen.getByLabelText('Name'), 'Bad Name');
    await user.type(screen.getByLabelText('Prompt text'), 'Hi');
    await user.click(screen.getByRole('button', { name: 'Save prompt' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/lowercase/);
    expect(createPrompt).not.toHaveBeenCalled();
  });
});
