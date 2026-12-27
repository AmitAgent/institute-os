import type { ComponentProps } from "react";
import { StatTile } from "@/components/ui/stat-tile";
import { formatPaise, formatPaiseShort } from "@/modules/finance/money";

/** An amount in a StatTile: short, in lakh or crore, with the exact amount below it whenever the short form rounds it off. */
export function MoneyTile({
  paise,
  ...tile
}: { paise: number } & Pick<
  ComponentProps<typeof StatTile>,
  "label" | "tone"
>) {
  const [short, exact] = [formatPaiseShort(paise), formatPaise(paise)];
  return (
    <StatTile {...tile} value={short} note={short === exact ? null : exact} />
  );
}
