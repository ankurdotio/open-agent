import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsDialog } from './SettingsDialog.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Fakes the instructions API: GET returns `saved`, PUT echoes the trimmed body or returns `putError`. */
function stubInstructionsApi(saved = { about: '', style: '' }, putError?: string) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== '/api/auth/me/instructions') throw new Error(`Unexpected request: ${url}`);
    if (init?.method === 'PUT') {
      if (putError) {
        return Response.json({ success: false, message: putError, error: { code: 'X', details: [] } }, { status: 500 });
      }
      const body = JSON.parse(String(init.body)) as { about: string; style: string };
      return Response.json({
        success: true,
        message: 'Saved',
        data: { instructions: { about: body.about.trim(), style: body.style.trim() } },
      });
    }
    return Response.json({ success: true, message: 'Loaded', data: { instructions: saved } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('SettingsDialog', () => {
  it('loads saved instructions and shows a character count for each field', async () => {
    stubInstructionsApi({ about: 'I study CS.', style: '' });
    render(<SettingsDialog onClose={vi.fn()} />);

    const about = await screen.findByRole('textbox', { name: 'About you' });
    await waitFor(() => expect(about).toHaveValue('I study CS.'));
    expect(screen.getByRole('dialog', { name: 'Custom instructions' })).toBeInTheDocument();
    expect(screen.getByText('11 / 1,500 characters')).toBeInTheDocument();
    expect(screen.getByText('0 / 1,500 characters')).toBeInTheDocument();
    expect(about).toHaveAttribute('maxLength', '1500');
  });

  it('keeps the fields and Save disabled when loading fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(
      { success: false, message: 'Could not load right now', error: { code: 'X', details: [] } },
      { status: 500 },
    )));
    render(<SettingsDialog onClose={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load right now');
    expect(screen.getByRole('textbox', { name: 'About you' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'How should QuietChat respond?' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('saves both fields, shows a saved state, and clears it after another edit', async () => {
    const fetchMock = stubInstructionsApi();
    const user = userEvent.setup();
    render(<SettingsDialog onClose={vi.fn()} />);
    const about = await screen.findByRole('textbox', { name: 'About you' });
    await waitFor(() => expect(about).toBeEnabled());

    await user.type(about, 'I am a student in Pune.');
    await user.type(screen.getByRole('textbox', { name: 'How should QuietChat respond?' }), 'Keep answers short.');
    expect(screen.getByText('23 / 1,500 characters')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/me/instructions', expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ about: 'I am a student in Pune.', style: 'Keep answers short.' }),
    }));

    await user.type(about, '!');
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });

  it('disables editing until a delayed save finishes', async () => {
    let finishSave: (response: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return new Promise<Response>((resolve) => { finishSave = resolve; });
      return Promise.resolve(Response.json({ success: true, message: 'Loaded', data: { instructions: { about: '', style: '' } } }));
    }));
    const user = userEvent.setup();
    render(<SettingsDialog onClose={vi.fn()} />);
    const about = await screen.findByRole('textbox', { name: 'About you' });
    await waitFor(() => expect(about).toBeEnabled());

    await user.type(about, 'Student');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(about).toBeDisabled();
    await user.type(about, ' ignored');
    expect(about).toHaveValue('Student');

    finishSave(Response.json({ success: true, message: 'Saved', data: { instructions: { about: 'Student', style: '' } } }));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(about).toBeEnabled();
    expect(about).toHaveValue('Student');
  });

  it('shows the server error and keeps the typed text when saving fails', async () => {
    stubInstructionsApi({ about: '', style: '' }, 'Could not save right now');
    const user = userEvent.setup();
    render(<SettingsDialog onClose={vi.fn()} />);
    const style = await screen.findByRole('textbox', { name: 'How should QuietChat respond?' });
    await waitFor(() => expect(style).toBeEnabled());

    await user.type(style, 'Use bullet points.');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save right now');
    expect(style).toHaveValue('Use bullet points.');
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });

  it('closes with the Close button and the Escape key', async () => {
    stubInstructionsApi();
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<SettingsDialog onClose={onClose} />);
    await screen.findByRole('dialog', { name: 'Custom instructions' });

    await user.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    await user.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
