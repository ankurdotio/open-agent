import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChartBlock } from './ChartBlock.tsx';

function chartJson(
  labels: string[],
  values: number[],
  series = [{ name: 'Revenue', values }],
  type: 'bar' | 'line' | 'pie' = 'bar',
) {
  return JSON.stringify({ type, title: 'Annual revenue', labels, series });
}

describe('ChartBlock', () => {
  it('renders grouped bars from a zero baseline and distinguishes series with patterns', () => {
    const json = chartJson(
      ['North', 'South'],
      [-10, 20],
      [
        { name: 'Actual', values: [-10, 20] },
        { name: 'Target', values: [5, 15] },
      ],
    );
    const { container } = render(<ChartBlock json={json} />);

    expect(screen.getByRole('img', { name: 'Bar chart: Annual revenue' })).toBeInTheDocument();
    expect(container.querySelectorAll('[data-testid="chart-bar"]')).toHaveLength(4);
    expect(container.querySelectorAll('pattern')).toHaveLength(2);

    const negativeBar = container.querySelector('[aria-label="Actual, North: -10"]');
    const positiveBar = container.querySelector('[aria-label="Actual, South: 20"]');
    expect(Number(negativeBar?.getAttribute('y'))).toBeGreaterThan(Number(positiveBar?.getAttribute('y')));
  });

  it('renders negative line values with distinct styles and markers for one label', () => {
    const json = chartJson(
      ['Today'],
      [-5],
      [
        { name: 'Loss', values: [-5] },
        { name: 'Gain', values: [7] },
      ],
      'line',
    );
    const { container } = render(<ChartBlock json={json} />);
    const svg = screen.getByRole('img', { name: 'Line chart: Annual revenue' });
    const lines = container.querySelectorAll('[data-testid="chart-line"]');
    const markers = container.querySelectorAll('[data-testid="chart-marker"]');

    expect(svg).toHaveAttribute('viewBox', '0 0 360 220');
    expect(lines).toHaveLength(2);
    expect(lines[0]).not.toHaveAttribute('stroke-dasharray');
    expect(lines[1]).toHaveAttribute('stroke-dasharray', '7 3');
    expect(markers).toHaveLength(2);
    expect(markers[0]).toHaveTextContent('Loss, Today: -5');
    expect(markers[0]?.firstElementChild?.tagName.toLowerCase()).toBe('circle');
    expect(markers[1]?.firstElementChild?.tagName.toLowerCase()).toBe('rect');
    expect(Number.isFinite(Number(markers[0]?.firstElementChild?.getAttribute('cy')))).toBe(true);
    expect(screen.getByRole('list', { name: 'Chart series' })).toHaveTextContent('LossGain');
  });

  it('shows exact values in the data table while keeping compact axis labels', () => {
    const { container } = render(
      <ChartBlock json={chartJson(['Fraction', 'Large'], [0.6000000000000001, 98765432])} />,
    );

    const button = screen.getByRole('button', { name: 'Show data' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);

    expect(screen.getByRole('table', { name: 'Annual revenue data' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '0.6000000000000001' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '98765432' })).toBeInTheDocument();
    expect(container.querySelector('svg[role="img"]')).toHaveClass('max-h-[360px]');
    expect(container.querySelector('svg[role="img"]')).toHaveTextContent('100M');
    expect(screen.getByRole('button', { name: 'Hide data' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('truncates long chart labels while retaining the full label in the table', () => {
    const longLabel = 'A very long category label that should not overlap';
    const { container } = render(<ChartBlock json={chartJson([longLabel], [5])} />);

    const chartLabel = container.querySelector('[data-testid="chart-label"]');
    expect(chartLabel?.firstChild?.textContent).not.toBe(longLabel);
    fireEvent.click(screen.getByRole('button', { name: 'Show data' }));
    expect(screen.getByRole('rowheader', { name: longLabel })).toBeInTheDocument();
  });

  it('renders all 50 categories within a 360-pixel SVG viewBox', () => {
    const labels = Array.from({ length: 50 }, (_, index) => `Category ${index + 1}`);
    const { container } = render(
      <ChartBlock
        json={chartJson(
          labels,
          labels.map((_, index) => index + 1),
        )}
      />,
    );

    expect(container.querySelector('svg[role="img"]')).toHaveAttribute('viewBox', '0 0 360 220');
    expect(container.querySelectorAll('[data-testid="chart-bar"]')).toHaveLength(50);
  });

  it('renders a single pie slice as a full circle with a labeled legend and shared table', () => {
    const json = chartJson(
      ['Everything'],
      [Number.MAX_VALUE],
      [{ name: 'Amount', values: [Number.MAX_VALUE] }],
      'pie',
    );
    const { container } = render(<ChartBlock json={json} />);

    expect(screen.getByRole('img', { name: 'Pie chart: Annual revenue' })).toHaveAttribute(
      'viewBox',
      '0 0 360 220',
    );
    expect(container.querySelector('[data-testid="chart-slice"]')?.tagName.toLowerCase()).toBe('circle');
    expect(screen.getByRole('list', { name: 'Chart categories' })).toHaveTextContent('Everything');
    fireEvent.click(screen.getByRole('button', { name: 'Show data' }));
    expect(screen.getByRole('cell', { name: String(Number.MAX_VALUE) })).toBeInTheDocument();
  });

  it('skips zero-value pie slices and normalizes large values without overflowing', () => {
    const json = chartJson(
      ['First', 'Zero', 'Second'],
      [Number.MAX_VALUE, 0, Number.MAX_VALUE],
      [{ name: 'Count', values: [Number.MAX_VALUE, 0, Number.MAX_VALUE] }],
      'pie',
    );
    const { container } = render(<ChartBlock json={json} />);
    const slices = container.querySelectorAll('[data-testid="chart-slice"]');

    expect(slices).toHaveLength(2);
    for (const slice of slices) {
      expect(slice.getAttribute('d')).not.toMatch(/NaN|Infinity/);
    }
    expect(container.querySelectorAll('pattern')).toHaveLength(3);
    expect(screen.getByRole('list', { name: 'Chart categories' })).toHaveTextContent('FirstZeroSecond');
    fireEvent.click(screen.getByRole('button', { name: 'Show data' }));
    expect(screen.getByRole('cell', { name: '0' })).toBeInTheDocument();
  });

  it('keeps a full pie visible when tiny values underflow during normalization', () => {
    const json = chartJson(
      ['Dominant', 'Tiny'],
      [Number.MAX_VALUE, Number.MIN_VALUE],
      [{ name: 'Amount', values: [Number.MAX_VALUE, Number.MIN_VALUE] }],
      'pie',
    );
    const { container } = render(<ChartBlock json={json} />);

    expect(container.querySelectorAll('[data-testid="chart-slice"]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="chart-slice"]')?.tagName.toLowerCase()).toBe(
      'circle',
    );
  });

  it('renders 50 pie slices and category patterns within the chart viewBox', () => {
    const labels = Array.from({ length: 50 }, (_, index) => `Category ${index + 1}`);
    const { container } = render(
      <ChartBlock
        json={chartJson(
          labels,
          labels.map(() => 1),
          undefined,
          'pie',
        )}
      />,
    );

    expect(screen.getByRole('img', { name: 'Pie chart: Annual revenue' })).toHaveAttribute(
      'viewBox',
      '0 0 360 220',
    );
    expect(container.querySelectorAll('[data-testid="chart-slice"]')).toHaveLength(50);
    expect(container.querySelectorAll('pattern')).toHaveLength(50);
    expect(screen.getByRole('list', { name: 'Chart categories' })).toHaveTextContent('Category 50');
  });

  it('creates unique SVG ids when multiple charts are rendered', () => {
    const json = chartJson(['A'], [1]);
    const { container } = render(
      <>
        <ChartBlock json={json} />
        <ChartBlock json={json} />
      </>,
    );
    const ids = Array.from(container.querySelectorAll('pattern')).map((pattern) =>
      pattern.getAttribute('id'),
    );

    expect(new Set(ids).size).toBe(2);
  });

  it('shows a placeholder while streaming without parsing incomplete JSON', () => {
    const { container } = render(<ChartBlock json="{" streaming />);

    expect(screen.getByRole('status', { name: 'Chart loading' })).toBeInTheDocument();
    expect(container.querySelector('svg')).not.toBeInTheDocument();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('keeps invalid chart data in a code block with a short note', () => {
    const { container } = render(<ChartBlock json='{"type":"bar"}' />);

    expect(screen.getByRole('note')).toHaveTextContent('Chart not shown:');
    expect(container.querySelector('pre code')).toHaveTextContent('{"type":"bar"}');
    expect(container.querySelector('svg[role="img"]')).not.toBeInTheDocument();
  });
  it('keeps y-axis labels distinct when values are close together', () => {
  const json = JSON.stringify({
    type: 'line',
    title: 'Close values',
    labels: ['A', 'B'],
    series: [{ name: 'Total', values: [10000, 10004] }],
  });
  const { container } = render(<ChartBlock json={json} />);
  const ticks = [...container.querySelectorAll('text[text-anchor="end"]')].map((tick) => tick.textContent);

  expect(ticks.length).toBeGreaterThan(1);
  expect(new Set(ticks).size).toBe(ticks.length);
});
});
