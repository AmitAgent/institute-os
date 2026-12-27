import { messages } from "@/lib/messages";

const m = messages.students;

export type LinkStatusKind = "access" | "unverified" | "revoked";

const styles: Record<LinkStatusKind, string> = {
  access: "border-success-line bg-success-soft text-success",
  unverified: "border-warning-line bg-warning-soft text-warning",
  revoked: "border-danger-line bg-danger-soft text-danger",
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
      className={`inline-block rounded-badge border px-2 py-0.5 text-xs font-medium ${styles[kind]}`}
    >
      {labels[kind]}
    </span>
  );
}
