import type { ReactNode } from "react";
import { EmptyState } from "@/components/ui/states";
import { cn } from "@/lib/cn";

/** Longer tables scroll inside their own box, so the headings stay in view. */
const STICKY_FROM = 15;

/**
 * The one table of the app: striped rows, headings that stay in view, and on a phone one card per row with the
 * heading beside each value. With `titleColumns`, the first cells share the card's first line, without headings: a
 * name and its class, for example. The roles are written out because `display: block` would otherwise remove them.
 */
export function DataTable({
  caption,
  headers,
  rows,
  emptyTitle,
  titleColumns = 0,
}: {
  caption: string;
  headers: string[];
  rows: ReactNode[][];
  emptyTitle?: string;
  titleColumns?: number;
}) {
  if (rows.length === 0) return <EmptyState title={emptyTitle} />;
  const long = rows.length > STICKY_FROM;
  return (
    <div
      className={cn(
        "overflow-x-auto rounded-card border border-line bg-surface max-sm:border-0 max-sm:bg-transparent",
        long && "sm:max-h-[75vh] sm:overflow-y-auto",
      )}
      {...(long ? { tabIndex: 0, role: "group", "aria-label": caption } : {})}
    >
      <table
        role="table"
        className="data-table w-full border-collapse text-left text-sm"
      >
        <caption className="sr-only">{caption}</caption>
        <thead role="rowgroup" className="max-sm:sr-only">
          <tr role="row">
            {headers.map((h, i) => (
              <th
                key={`${i}${h}`}
                role="columnheader"
                scope="col"
                className="sticky top-0 z-[1] border-b border-line-strong bg-sunken px-3 py-2.5 font-semibold"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((cells, i) => (
            <tr
              key={i}
              role="row"
              className="max-sm:rounded-card max-sm:border max-sm:border-line max-sm:bg-surface max-sm:p-3 max-sm:shadow-card sm:border-b sm:border-line sm:last:border-b-0 sm:even:bg-canvas"
            >
              {cells.map((c, j) => (
                <td
                  key={j}
                  role="cell"
                  data-label={j < titleColumns ? "" : (headers[j] ?? "")}
                  data-title={j < titleColumns ? "" : undefined}
                  className="max-sm:py-1 sm:px-3 sm:py-row"
                >
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export { DataTable as Table };
