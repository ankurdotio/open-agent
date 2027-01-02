import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import { getUsageSummary, type UsageSummary } from '../api/usage.ts';
import { ThemeToggle } from '../components/ThemeToggle.tsx';

type Period = 7 | 30;

const cardClass = 'rounded-panel bg-surface p-6';

function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value);
}

function formatDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function getErrorMessage(reason: unknown): string {
  if (reason instanceof ApiError) return reason.message;
  return 'Unable to load usage data. Please try again.';
}

export function UsagePage() {
  const [days, setDays] = useState<Period>(7);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function loadUsage() {
      setLoading(true);
      setError('');

      try {
        const result = await getUsageSummary(days);

        if (!cancelled) {
          setUsage(result);
        }
      } catch (reason) {
        if (!cancelled) {
          setError(getErrorMessage(reason));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadUsage();

    return () => {
      cancelled = true;
    };
  }, [days, retryCount]);

  const maxDailyMessages = Math.max(1, ...(usage?.daily.map((day) => day.messagesSent + day.answers) ?? []));

  const hasActivity = Boolean(usage && (usage.messagesSent > 0 || usage.answers > 0));

  return (
    <div className="min-h-dvh bg-background px-6 pb-16">
      <header className="mx-auto flex max-w-4xl items-center justify-between py-6">
        <Link to="/chats" className="font-medium text-accent hover:underline">
          Back to chats
        </Link>
        <ThemeToggle />
      </header>

      <main className="mx-auto max-w-4xl space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-[32px] leading-tight">Your usage</h1>
            <p className="mt-2 text-sm text-muted">Understand how you use QuietChat.</p>
          </div>

          <div className="flex rounded-full bg-surface p-1" role="group" aria-label="Usage period">
            <button
              type="button"
              aria-pressed={days === 7}
              onClick={() => setDays(7)}
              className={`rounded-full px-5 py-2 text-sm ${
                days === 7 ? 'bg-accent font-medium text-accent-text' : 'text-muted hover:text-text'
              }`}
            >
              7 days
            </button>

            <button
              type="button"
              aria-pressed={days === 30}
              onClick={() => setDays(30)}
              className={`rounded-full px-5 py-2 text-sm ${
                days === 30 ? 'bg-accent font-medium text-accent-text' : 'text-muted hover:text-text'
              }`}
            >
              30 days
            </button>
          </div>
        </div>

        {loading && (
          <p role="status" className="py-12 text-center text-muted">
            Loading usage data...
          </p>
        )}

        {!loading && error && (
          <div className={`${cardClass} text-center`}>
            <p role="alert" className="text-danger">
              {error}
            </p>
            <button
              type="button"
              onClick={() => setRetryCount((count) => count + 1)}
              className="mt-4 text-sm font-medium text-accent hover:underline"
            >
              Try again
            </button>
          </div>
        )}

        {!loading && !error && usage && (
          <>
            {usage.hasEstimatedTokens && (
              <p role="status" className="text-sm text-muted">
                Some token counts are estimated.
              </p>
            )}

            {!hasActivity && (
              <div className={cardClass}>
                <p className="text-center text-muted">
                  No usage recorded in the last {days} days. Start a conversation to see your usage here.
                </p>
              </div>
            )}

            <section aria-label="Usage totals">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className={cardClass}>
                  <p className="text-sm text-muted">Messages sent</p>
                  <p className="mt-3 font-display text-3xl">{formatNumber(usage.messagesSent)}</p>
                </div>

                <div className={cardClass}>
                  <p className="text-sm text-muted">Answers</p>
                  <p className="mt-3 font-display text-3xl">{formatNumber(usage.answers)}</p>
                </div>

                <div className={cardClass}>
                  <p className="text-sm text-muted">Input tokens</p>
                  <p className="mt-3 font-display text-3xl">{formatNumber(usage.inputTokens)}</p>
                </div>

                <div className={cardClass}>
                  <p className="text-sm text-muted">Output tokens</p>
                  <p className="mt-3 font-display text-3xl">{formatNumber(usage.outputTokens)}</p>
                </div>
              </div>
            </section>

            <section className={cardClass}>
              <h2 className="font-display text-xl">Daily activity</h2>
              <p className="mt-1 text-sm text-muted">Messages and answers for each day.</p>

              <ol aria-label="Daily usage" className="mt-6 space-y-5">
                {usage.daily.map((day) => {
                  const total = day.messagesSent + day.answers;
                  const width = (total / maxDailyMessages) * 100;

                  return (
                    <li key={day.date}>
                      <div className="flex flex-wrap justify-between gap-2 text-sm">
                        <span className="font-medium">{formatDate(day.date)}</span>
                        <span className="text-muted">
                          {day.messagesSent} messages · {day.answers} answers
                        </span>
                      </div>

                      <div aria-hidden="true" className="mt-2 h-2 overflow-hidden rounded-full bg-field">
                        <div className="h-full rounded-full bg-accent" style={{ width: `${width}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>

            <section className={cardClass}>
              <h2 className="font-display text-xl">Most used tools</h2>
              <p className="mt-1 text-sm text-muted">Tools used in your answers during this period.</p>

              {usage.topTools.length === 0 ? (
                <p className="mt-5 text-sm text-muted">No tools used during this period.</p>
              ) : (
                <ol className="mt-5 space-y-4">
                  {usage.topTools.map((tool) => (
                    <li key={tool.name} className="flex items-center justify-between gap-4 text-sm">
                      <span className="font-medium">{tool.name}</span>
                      <span className="text-muted">{formatNumber(tool.count)} answers</span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
