import { useId, useState } from 'react';
import { validateChartJson, type ChartDefinition } from '../charts/chartSchema.ts';
import { niceNumberScale } from '../charts/scale.ts';
import { MarkdownCodeBlock } from './MarkdownCodeBlock.tsx';

const WIDTH = 360;
const HEIGHT = 220;
const PLOT_LEFT = 48;
const PLOT_RIGHT = 8;
const PLOT_TOP = 16;
const PLOT_BOTTOM = 164;
const SERIES_COLORS = [
  'var(--chart-series-1)',
  'var(--chart-series-2)',
  'var(--chart-series-3)',
  'var(--chart-series-4)',
] as const;
const LINE_DASHES = ['', '7 3', '2 3', '8 2 2 2'] as const;
const LINE_MARKERS = ['circle', 'square', 'diamond', 'triangle'] as const;
const PIE_PATTERN_STYLES = 8;

function formatTick(value: number, max: number, step: number): string {
  const needed = Math.floor(Math.log10(max)) - Math.floor(Math.log10(step)) + 1;
  const magnitude = Math.abs(value);
  const notation = magnitude >= 1e15 ? 'scientific' : magnitude >= 1e6 ? 'compact' : 'standard';
  return new Intl.NumberFormat('en', {
    maximumSignificantDigits: Math.min(21, Math.max(4, needed)),
    notation,
  }).format(value);
}
function truncateLabel(label: string, maxCharacters: number): string {
  const characters = [...label];
  if (characters.length <= maxCharacters) return label;
  if (maxCharacters === 1) return '…';
  return `${characters.slice(0, maxCharacters - 1).join('')}…`;
}

function yPosition(value: number, min: number, max: number): number {
  const magnitude = Math.max(Math.abs(min), Math.abs(max), Math.abs(value));
  const minUnits = min / magnitude;
  const maxUnits = max / magnitude;
  const valueUnits = value / magnitude;
  const ratio = (valueUnits - minUnits) / (maxUnits - minUnits);
  return PLOT_BOTTOM - ratio * (PLOT_BOTTOM - PLOT_TOP);
}

function renderYGrid(scale: ReturnType<typeof niceNumberScale>) {
  return scale.ticks.map((tick) => {
    const y = yPosition(tick, scale.min, scale.max);
    return (
      <g key={`${tick}`}>
        <line
          x1={PLOT_LEFT}
          x2={WIDTH - PLOT_RIGHT}
          y1={y}
          y2={y}
          stroke="var(--hover)"
          strokeWidth={tick === 0 ? 1.5 : 1}
        />
        <text x={PLOT_LEFT - 6} y={y + 3} textAnchor="end" fontSize="9" fill="var(--muted)">
          {formatTick(tick, Math.max(Math.abs(scale.min), Math.abs(scale.max)), scale.step)}
        </text>
      </g>
    );
  });
}

function renderSeriesPatterns(count: number, id: string) {
  return Array.from({ length: count }, (_, seriesIndex) => {
    const patternId = `${id}-series-${seriesIndex}`;
    return (
      <pattern key={seriesIndex} id={patternId} width="8" height="8" patternUnits="userSpaceOnUse">
        <rect width="8" height="8" fill={SERIES_COLORS[seriesIndex]} />
        {seriesIndex === 0 && (
          <path d="M-2 8 8-2M2 10 10 2" fill="none" stroke="var(--surface)" strokeWidth="1.5" />
        )}
        {seriesIndex === 1 && <path d="M0 2h8M0 6h8" fill="none" stroke="var(--surface)" strokeWidth="1.5" />}
        {seriesIndex === 2 && <circle cx="2" cy="2" r="1.25" fill="var(--surface)" />}
        {seriesIndex === 3 && (
          <path
            d="M-2 2 2-2M0 8 8 0M6 10 10 6M-2 6 2 10M0 0 8 8M6-2 10 2"
            fill="none"
            stroke="var(--surface)"
            strokeWidth="1.25"
          />
        )}
      </pattern>
    );
  });
}

function renderPiePattern(index: number, id: string) {
  const style = index % PIE_PATTERN_STYLES;
  const tileSize = 6 + Math.floor(index / PIE_PATTERN_STYLES) * 2;
  const patternId = `${id}-slice-${index}`;
  return (
    <pattern key={index} id={patternId} width={tileSize} height={tileSize} patternUnits="userSpaceOnUse">
      <rect width={tileSize} height={tileSize} fill={SERIES_COLORS[index % SERIES_COLORS.length]} />
      {style === 0 && (
        <path
          d={`M-${tileSize / 2} ${tileSize}L${tileSize} -${tileSize / 2}M0 ${tileSize * 1.5}L${tileSize * 1.5} 0`}
          fill="none"
          stroke="var(--surface)"
          strokeWidth="1.25"
        />
      )}
      {style === 1 && (
        <path
          d={`M0 ${tileSize / 3}H${tileSize}M0 ${tileSize * (2 / 3)}H${tileSize}`}
          fill="none"
          stroke="var(--surface)"
          strokeWidth="1.25"
        />
      )}
      {style === 2 && (
        <path
          d={`M${tileSize / 3} 0V${tileSize}M${tileSize * (2 / 3)} 0V${tileSize}`}
          fill="none"
          stroke="var(--surface)"
          strokeWidth="1.25"
        />
      )}
      {style === 3 && (
        <>
          <circle cx={tileSize / 4} cy={tileSize / 4} r="1" fill="var(--surface)" />
          <circle cx={tileSize * 0.75} cy={tileSize * 0.75} r="1" fill="var(--surface)" />
        </>
      )}
      {style === 4 && (
        <path
          d={`M-${tileSize / 2} ${tileSize}L${tileSize} -${tileSize / 2}M0 ${tileSize * 1.5}L${tileSize * 1.5} 0M-${tileSize / 2} 0L${tileSize} ${tileSize * 1.5}M0 -${tileSize / 2}L${tileSize * 1.5} ${tileSize}`}
          fill="none"
          stroke="var(--surface)"
          strokeWidth="1"
        />
      )}
      {style === 5 && (
        <path
          d={`M0 ${tileSize / 2}H${tileSize}M${tileSize / 2} 0V${tileSize}`}
          fill="none"
          stroke="var(--surface)"
          strokeWidth="1.25"
        />
      )}
      {style === 6 && (
        <path
          d={`M0 ${tileSize / 2}H${tileSize / 4}L${tileSize / 2} ${tileSize / 4}L${tileSize * 0.75} ${tileSize / 2}H${tileSize}`}
          fill="none"
          stroke="var(--surface)"
          strokeWidth="1.25"
        />
      )}
      {style === 7 && (
        <>
          <rect
            x={tileSize / 8}
            y={tileSize / 8}
            width={tileSize / 4}
            height={tileSize / 4}
            fill="var(--surface)"
          />
          <rect
            x={tileSize * 0.625}
            y={tileSize * 0.625}
            width={tileSize / 4}
            height={tileSize / 4}
            fill="var(--surface)"
          />
        </>
      )}
    </pattern>
  );
}

function renderMarkerGlyph(seriesIndex: number, x: number, y: number, size: number) {
  const shape = LINE_MARKERS[seriesIndex];
  const color = SERIES_COLORS[seriesIndex];
  if (shape === 'circle') {
    return <circle cx={x} cy={y} r={size} fill="var(--surface)" stroke={color} strokeWidth="1.5" />;
  }
  if (shape === 'square') {
    return (
      <rect
        x={x - size}
        y={y - size}
        width={size * 2}
        height={size * 2}
        fill="var(--surface)"
        stroke={color}
        strokeWidth="1.5"
      />
    );
  }
  if (shape === 'diamond') {
    return (
      <path
        d={`M${x} ${y - size * 1.3}L${x + size * 1.3} ${y}L${x} ${y + size * 1.3}L${x - size * 1.3} ${y}Z`}
        fill="var(--surface)"
        stroke={color}
        strokeWidth="1.5"
      />
    );
  }
  return (
    <path
      d={`M${x} ${y - size * 1.3}L${x + size * 1.2} ${y + size}L${x - size * 1.2} ${y + size}Z`}
      fill="var(--surface)"
      stroke={color}
      strokeWidth="1.5"
    />
  );
}

function renderBarChart(chart: ChartDefinition, id: string) {
  const values = chart.series.flatMap((series) => series.values);
  const scale = niceNumberScale(values, true);
  const baseline = yPosition(0, scale.min, scale.max);
  const plotWidth = WIDTH - PLOT_LEFT - PLOT_RIGHT;
  const bandWidth = plotWidth / chart.labels.length;
  const groupWidth = bandWidth * 0.76;
  const barWidth = groupWidth / chart.series.length;
  const labelStride = Math.max(1, Math.ceil(24 / bandWidth));
  const maxLabelCharacters = Math.max(1, Math.floor((bandWidth * labelStride - 6) / 6));

  return (
    <svg
      role="img"
      aria-label={`Bar chart: ${chart.title}`}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className="block h-auto max-h-[360px] w-full"
    >
      <defs>{renderSeriesPatterns(chart.series.length, id)}</defs>
      {renderYGrid(scale)}
      {chart.labels.map((label, labelIndex) => {
        const center = PLOT_LEFT + labelIndex * bandWidth + bandWidth / 2;
        const finalLabel = chart.labels.length - 1;
        const finalLabelHasRoom = finalLabel === 0 || finalLabel % labelStride >= labelStride - 1;
        const visible = labelIndex % labelStride === 0 || (labelIndex === finalLabel && finalLabelHasRoom);
        return (
          <g key={`${labelIndex}-${label}`}>
            {chart.series.map((series, seriesIndex) => {
              const value = series.values[labelIndex]!;
              const valueY = yPosition(value, scale.min, scale.max);
              const x = center - groupWidth / 2 + seriesIndex * barWidth;
              const y = Math.min(baseline, valueY);
              return (
                <rect
                  key={seriesIndex}
                  x={x}
                  y={y}
                  width={barWidth}
                  height={Math.abs(valueY - baseline)}
                  fill={`url(#${id}-series-${seriesIndex})`}
                  stroke={SERIES_COLORS[seriesIndex]}
                  strokeWidth="0.5"
                  data-testid="chart-bar"
                  aria-label={`${series.name}, ${label}: ${value}`}
                >
                  <title>
                    {series.name}, {label}: {value}
                  </title>
                </rect>
              );
            })}
            {visible && (
              <text
                x={center}
                y={PLOT_BOTTOM + 17}
                textAnchor="middle"
                fontSize="9"
                fill="var(--muted)"
                data-testid="chart-label"
              >
                {truncateLabel(label, maxLabelCharacters)}
                <title>{label}</title>
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function renderLineChart(chart: ChartDefinition) {
  const values = chart.series.flatMap((series) => series.values);
  const scale = niceNumberScale(values);
  const plotWidth = WIDTH - PLOT_LEFT - PLOT_RIGHT;
  const bandWidth = plotWidth / chart.labels.length;
  const labelStride = Math.max(1, Math.ceil(24 / bandWidth));
  const maxLabelCharacters = Math.max(1, Math.floor((bandWidth * labelStride - 6) / 6));
  return (
    <svg
      role="img"
      aria-label={`Line chart: ${chart.title}`}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className="block h-auto max-h-[360px] w-full"
    >
      {renderYGrid(scale)}
      {chart.series.map((series, seriesIndex) => {
        const points = series.values.map((value, labelIndex) => ({
          x: PLOT_LEFT + labelIndex * bandWidth + bandWidth / 2,
          y: yPosition(value, scale.min, scale.max),
          value,
          label: chart.labels[labelIndex]!,
        }));
        const path = points.map(({ x, y }, index) => `${index === 0 ? 'M' : 'L'}${x} ${y}`).join(' ');
        return (
          <g key={seriesIndex}>
            <path
              d={path}
              fill="none"
              stroke={SERIES_COLORS[seriesIndex]}
              strokeWidth="2"
              strokeDasharray={LINE_DASHES[seriesIndex] || undefined}
              data-testid="chart-line"
              aria-label={series.name}
            />
            {points.map(({ x, y, value, label }, pointIndex) => (
              <g
                key={pointIndex}
                data-testid="chart-marker"
                aria-label={`${series.name}, ${label}: ${value}`}
              >
                {renderMarkerGlyph(seriesIndex, x, y, 3.5)}
                <title>
                  {series.name}, {label}: {value}
                </title>
              </g>
            ))}
          </g>
        );
      })}
      {chart.labels.map((label, labelIndex) => {
        const finalLabel = chart.labels.length - 1;
        const finalLabelHasRoom = finalLabel === 0 || finalLabel % labelStride >= labelStride - 1;
        const visible = labelIndex % labelStride === 0 || (labelIndex === finalLabel && finalLabelHasRoom);
        if (!visible) return null;
        const center = PLOT_LEFT + labelIndex * bandWidth + bandWidth / 2;
        return (
          <text
            key={`${labelIndex}-${label}`}
            x={center}
            y={PLOT_BOTTOM + 17}
            textAnchor="middle"
            fontSize="9"
            fill="var(--muted)"
            data-testid="chart-label"
          >
            {truncateLabel(label, maxLabelCharacters)}
            <title>{label}</title>
          </text>
        );
      })}
    </svg>
  );
}

function renderPieChart(chart: ChartDefinition, id: string) {
  const values = chart.series[0]!.values;
  const largestValue = Math.max(...values);
  const normalizedValues = values.map((value) => value / largestValue);
  const total = normalizedValues.reduce((sum, value) => sum + value, 0);
  const positiveSlices = values.filter((value) => value > 0).length;
  const centerX = WIDTH / 2;
  const centerY = HEIGHT / 2;
  const radius = 82;
  let startAngle = -Math.PI / 2;

  return (
    <svg
      role="img"
      aria-label={`Pie chart: ${chart.title}`}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className="block h-auto max-h-[360px] w-full"
    >
      <defs>{chart.labels.map((_, index) => renderPiePattern(index, id))}</defs>
      {values.map((value, index) => {
        if (value === 0) return null;
        const fraction = normalizedValues[index]! / total;
        const endAngle = startAngle + fraction * Math.PI * 2;
        if (fraction === 0 || endAngle === startAngle) return null;
        const label = chart.labels[index]!;
        const slice =
          positiveSlices === 1 || fraction >= 1 ? (
            <circle
              key={index}
              cx={centerX}
              cy={centerY}
              r={radius}
              fill={`url(#${id}-slice-${index})`}
              stroke="var(--surface)"
              strokeWidth="1"
              data-testid="chart-slice"
              aria-label={`${label}: ${value}`}
            >
              <title>
                {label}: {value}
              </title>
            </circle>
          ) : (
            <path
              key={index}
              d={`M${centerX} ${centerY}L${centerX + radius * Math.cos(startAngle)} ${centerY + radius * Math.sin(startAngle)}A${radius} ${radius} 0 ${fraction > 0.5 ? 1 : 0} 1 ${centerX + radius * Math.cos(endAngle)} ${centerY + radius * Math.sin(endAngle)}Z`}
              fill={`url(#${id}-slice-${index})`}
              stroke="var(--surface)"
              strokeWidth="1"
              data-testid="chart-slice"
              aria-label={`${label}: ${value}`}
            >
              <title>
                {label}: {value}
              </title>
            </path>
          );
        startAngle = endAngle;
        return slice;
      })}
    </svg>
  );
}

function renderChartSvg(chart: ChartDefinition, id: string) {
  if (chart.type === 'bar') return renderBarChart(chart, id);
  if (chart.type === 'line') return renderLineChart(chart);
  return renderPieChart(chart, id);
}

function ChartLegend({ chart, id }: { chart: ChartDefinition; id: string }) {
  const isPie = chart.type === 'pie';
  const entries = isPie ? chart.labels : chart.series.map((series) => series.name);
  return (
    <ul
      className="flex max-w-full flex-wrap gap-x-4 gap-y-1 text-xs text-muted"
      aria-label={isPie ? 'Chart categories' : 'Chart series'}
    >
      {entries.map((label, index) => (
        <li key={index} className="flex min-w-0 max-w-full items-center gap-1.5">
          <svg aria-hidden="true" width="24" height="14" viewBox="0 0 24 14">
            {isPie ? (
              <rect
                x="1"
                y="1"
                width="12"
                height="12"
                fill={`url(#${id}-slice-${index})`}
                stroke={SERIES_COLORS[index % SERIES_COLORS.length]}
              />
            ) : chart.type === 'line' ? (
              <>
                <line
                  x1="1"
                  x2="23"
                  y1="7"
                  y2="7"
                  stroke={SERIES_COLORS[index]}
                  strokeWidth="2"
                  strokeDasharray={LINE_DASHES[index] || undefined}
                />
                {renderMarkerGlyph(index, 12, 7, 2.5)}
              </>
            ) : (
              <rect
                x="1"
                y="1"
                width="12"
                height="12"
                fill={`url(#${id}-series-${index})`}
                stroke={SERIES_COLORS[index]}
              />
            )}
          </svg>
          <span className="break-words">{label}</span>
        </li>
      ))}
    </ul>
  );
}
export function ChartBlock({ json, streaming = false }: { json: string; streaming?: boolean }) {
  const generatedId = useId();
  const id = `chart-${generatedId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [showData, setShowData] = useState(false);

  if (streaming) {
    return (
      <div
        role="status"
        aria-label="Chart loading"
        className="my-5 h-[220px] w-full animate-pulse rounded-card bg-field"
      />
    );
  }

  const result = validateChartJson(json);
  if (!result.success) {
    return (
      <div className="my-5">
        <MarkdownCodeBlock>
          <code>{json}</code>
        </MarkdownCodeBlock>
        <p role="note" className="text-sm text-muted">
          Chart not shown: {result.error}
        </p>
      </div>
    );
  }

  const chart = result.data;

  return (
    <figure className="my-5 min-w-0 max-w-full">
      <figcaption className="mb-2 font-semibold">{chart.title}</figcaption>
      {renderChartSvg(chart, id)}
      <ChartLegend chart={chart} id={id} />

      <button
        type="button"
        aria-expanded={showData}
        aria-controls={`${id}-table`}
        onClick={() => setShowData((shown) => !shown)}
        className="mt-2 rounded px-3 py-1 text-sm text-accent hover:bg-hover"
      >
        {showData ? 'Hide data' : 'Show data'}
      </button>
      {showData && (
        <div id={`${id}-table`} className="mt-2 max-w-full overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">{chart.title} data</caption>
            <thead>
              <tr>
                <th scope="col" className="border-b border-hover px-2 py-1">
                  Label
                </th>
                {chart.series.map((series, seriesIndex) => (
                  <th key={seriesIndex} scope="col" className="border-b border-hover px-2 py-1">
                    {series.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {chart.labels.map((label, labelIndex) => (
                <tr key={`${labelIndex}-${label}`}>
                  <th scope="row" className="border-b border-hover px-2 py-1 font-normal">
                    {label}
                  </th>
                  {chart.series.map((series, seriesIndex) => (
                    <td key={seriesIndex} className="border-b border-hover px-2 py-1">
                      {series.values[labelIndex]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </figure>
  );
}
