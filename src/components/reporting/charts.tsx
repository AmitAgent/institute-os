/**
 * Server-side SVG charts (Phase 45, ADR-0054): no client JavaScript and no chart library. Every chart is an image
 * with a text summary for screen readers, and a "Show as a table" fallback with the exact figures, so nothing is only
 * readable as a picture. Values are recorded figures; nothing is estimated.
 */
export type ChartRow = {
  label: string;
  /** The bar's length. Null means "no data" (shown as a gap, never as zero). */
  value: number | null;
  /** What the table and tooltip show. */
  display: string;
};

const W = 640;

function Fallback({
  caption,
  rows,
  valueHeading,
}: {
  caption: string;
  rows: ChartRow[];
  valueHeading: string;
}) {
  return (
    <details className="text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
        Show as a table
      </summary>
      <table className="mt-2 w-full border-collapse">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="border-b border-line py-1 text-left">
              &nbsp;
            </th>
            <th scope="col" className="border-b border-line py-1 text-right">
              {valueHeading}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <th scope="row" className="py-1 text-left font-normal">
                {r.label}
              </th>
              <td className="py-1 text-right tabular-nums">{r.display}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/** Columns over time (days or months). Labels are thinned so they never overlap. */
export function ColumnChart({
  title,
  rows,
  valueHeading,
  max,
}: {
  title: string;
  rows: ChartRow[];
  valueHeading: string;
  /** Fixed top of the scale (100 for percentages); otherwise the largest value. */
  max?: number;
}) {
  const H = 180;
  const top = 12;
  const bottom = 28;
  const plot = H - top - bottom;
  const peak = max ?? Math.max(1, ...rows.map((r) => r.value ?? 0));
  const step = W / Math.max(1, rows.length);
  const bar = Math.max(2, step * 0.7);
  const every = Math.ceil(rows.length / 8);
  const withData = rows.filter((r) => r.value !== null);
  const summary = `${title}: ${withData.length} of ${rows.length} with data; highest ${
    withData.length
      ? withData.reduce((a, b) => ((b.value ?? 0) > (a.value ?? 0) ? b : a))
          .display
      : "none"
  }.`;
  return (
    <figure className="flex min-w-0 flex-col gap-2 rounded-card border border-line bg-surface p-card shadow-card">
      <figcaption className="font-medium">{title}</figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={summary}
        className="h-auto w-full"
      >
        <line
          x1={0}
          x2={W}
          y1={top + plot}
          y2={top + plot}
          className="stroke-line-strong"
        />
        {rows.map((r, i) => {
          const h = r.value === null ? 0 : (r.value / peak) * plot;
          const x = i * step + (step - bar) / 2;
          return (
            <g key={r.label}>
              {r.value === null ? null : (
                <rect
                  x={x}
                  y={top + plot - h}
                  width={bar}
                  height={Math.max(h, r.value > 0 ? 1 : 0)}
                  className="fill-brand"
                >
                  <title>{`${r.label}: ${r.display}`}</title>
                </rect>
              )}
              {i % every === 0 ? (
                <text
                  x={i * step + step / 2}
                  y={H - 8}
                  textAnchor="middle"
                  className="fill-ink-muted text-[11px]"
                >
                  {r.label}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <Fallback caption={title} rows={rows} valueHeading={valueHeading} />
    </figure>
  );
}

/** Horizontal bars for categories (branches, programs, funnel stages). */
export function BarList({
  title,
  rows,
  valueHeading,
}: {
  title: string;
  rows: ChartRow[];
  valueHeading: string;
}) {
  const row = 28;
  const labelW = 220;
  const H = Math.max(row, rows.length * row);
  const peak = Math.max(1, ...rows.map((r) => r.value ?? 0));
  const summary = `${title}: ${rows.map((r) => `${r.label} ${r.display}`).join("; ")}.`;
  return (
    <figure className="flex min-w-0 flex-col gap-2 rounded-card border border-line bg-surface p-card shadow-card">
      <figcaption className="font-medium">{title}</figcaption>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-muted">No data.</p>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={summary}
          className="h-auto w-full"
        >
          {rows.map((r, i) => {
            const w = ((r.value ?? 0) / peak) * (W - labelW - 90);
            return (
              <g key={r.label} transform={`translate(0 ${i * row})`}>
                <text
                  x={labelW - 8}
                  y={row / 2 + 4}
                  textAnchor="end"
                  className="fill-ink text-[12px]"
                >
                  {r.label.length > 32 ? `${r.label.slice(0, 31)}…` : r.label}
                </text>
                <rect
                  x={labelW}
                  y={5}
                  width={Math.max(w, (r.value ?? 0) > 0 ? 1 : 0)}
                  height={row - 10}
                  className="fill-brand"
                />
                <text
                  x={labelW + w + 6}
                  y={row / 2 + 4}
                  className="fill-ink text-[12px]"
                >
                  {r.display}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      <Fallback caption={title} rows={rows} valueHeading={valueHeading} />
    </figure>
  );
}
