import { messages } from "@/lib/messages";

const m = messages.students;

export type LinkStatusKind = "access" | "unverified" | "revoked";

const styles: Record<LinkStatusKind, string> = {
  access: "border-green-700 bg-green-50 text-green-950",
  unverified: "border-amber-700 bg-amber-50 text-amber-950",
  revoked: "border-red-700 bg-red-50 text-red-950",
};

const labels: Record<LinkStatusKind, string> = {
  access: m.statusGrantsAccess,
  unverified: m.statusUnverified,
  revoked: m.statusRevoked,
};

/** What a link currently grants, as words and never as colour alone. */
export function linkStatusKind(link: {
  grantsAccess: boolean;
  accessStatus: string;
}): LinkStatusKind {
  if (link.accessStatus === "revoked") return "revoked";
  return link.grantsAccess ? "access" : "unverified";
}

export function LinkStatusBadge({ kind }: { kind: LinkStatusKind }) {
  return (
    <span
      className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${styles[kind]}`}
    >
      {labels[kind]}
    </span>
  );
}
