import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getUsageSummary } from '../api/usage.ts';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';
import { UsagePage } from './UsagePage.tsx';

vi.mock('../api/usage.ts', () => ({
  getUsageSummary: vi.fn(),
}));

const mockUsage = {
  messagesSent: 12,
  answers: 10,
  inputTokens: 1500,
  outputTokens: 2500,
  hasEstimatedTokens: false,
  daily: [
    {
      date: '2026-12-30',
      messagesSent: 5,
      answers: 4,
      inputTokens: 600,
      outputTokens: 900,
    },
    {
      date: '2026-12-31',
      messagesSent: 7,
      answers: 6,
      inputTokens: 900,
      outputTokens: 1600,
    },
  ],
  topTools: [
    { name: 'calculator', count: 5 },
    { name: 'search', count: 3 },
  ],
};

function renderUsage() {
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <UsagePage />
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe('UsagePage', () => {
  beforeEach(() => {
    vi.mocked(getUsageSummary).mockReset();
  });

  it('shows the loading state', () => {
    vi.mocked(getUsageSummary).mockReturnValue(new Promise(() => {}));

    renderUsage();

    expect(screen.getByRole('status')).toHaveTextContent('Loading usage data...');
  });

  it('shows usage totals, daily activity and top tools', async () => {
    vi.mocked(getUsageSummary).mockResolvedValue(mockUsage);

    renderUsage();

    expect(await screen.findByText('1,500')).toBeInTheDocument();
    expect(screen.getByText('2,500')).toBeInTheDocument();
    expect(screen.getByText('Messages sent')).toBeInTheDocument();
    expect(screen.getByText('Answers')).toBeInTheDocument();

    expect(screen.getByText('calculator')).toBeInTheDocument();
    expect(screen.getByText('search')).toBeInTheDocument();

    expect(screen.getByLabelText('Daily usage')).toBeInTheDocument();
    expect(screen.getByText('5 messages · 4 answers')).toBeInTheDocument();
  });

  it('shows the empty state when there is no usage', async () => {
    vi.mocked(getUsageSummary).mockResolvedValue({
      ...mockUsage,
      messagesSent: 0,
      answers: 0,
      inputTokens: 0,
      outputTokens: 0,
      daily: [],
      topTools: [],
    });

    renderUsage();

    expect(await screen.findByText(/No usage recorded in the last 7 days/)).toBeInTheDocument();

    expect(screen.getByText('No tools used during this period.')).toBeInTheDocument();
  });

  it('shows a notice when token counts are estimated', async () => {
    vi.mocked(getUsageSummary).mockResolvedValue({
      ...mockUsage,
      hasEstimatedTokens: true,
    });

    renderUsage();

    expect(await screen.findByText('Some token counts are estimated.')).toBeInTheDocument();
  });

  it('shows an error and retries the request', async () => {
    vi.mocked(getUsageSummary)
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce(mockUsage);

    const user = userEvent.setup();
    renderUsage();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unable to load usage data. Please try again.',
    );

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('calculator')).toBeInTheDocument();
    expect(getUsageSummary).toHaveBeenCalledTimes(2);
  });

  it('loads 30 days of usage when the period changes', async () => {
    vi.mocked(getUsageSummary).mockResolvedValue(mockUsage);

    const user = userEvent.setup();
    renderUsage();

    await screen.findByText('calculator');

    await user.click(screen.getByRole('button', { name: '30 days' }));

    expect(getUsageSummary).toHaveBeenLastCalledWith(30);
  });
});
