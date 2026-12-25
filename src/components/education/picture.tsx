import { cn } from "@/lib/cn";
import { pictureList, picturePaths } from "@/modules/education/pictures";

/** Built-in pictures drawn as SVG (ADR-0088). The words the teacher wrote are the text alternative. */
export function Picture({
  spec,
  itemClassName = "h-16 w-16 sm:h-20 sm:w-20",
  className,
}: {
  spec: string | undefined;
  itemClassName?: string;
  className?: string;
}) {
  const items = pictureList(spec);
  if (!items.length) return null;
  return (
    <span
      role="img"
      aria-label={spec}
      className={cn("flex flex-wrap items-end gap-2", className)}
    >
      {items.map((item, i) => (
        <svg
          key={i}
          viewBox="0 0 100 100"
          aria-hidden="true"
          className={cn("shrink-0", itemClassName)}
        >
          <g
            transform={`translate(${50 - 50 * item.scale} ${100 - 100 * item.scale}) scale(${item.scale})`}
          >
            {picturePaths(item).map((p, j) => (
              <path
                key={j}
                d={p.d}
                fill={p.fill === "main" ? item.color : p.fill}
                stroke={p.stroke}
                strokeWidth={p.width}
                strokeLinecap="round"
              />
            ))}
          </g>
        </svg>
      ))}
    </span>
  );
}
