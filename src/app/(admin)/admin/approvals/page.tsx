import {
  ApprovalPolicyForm,
  CancelApprovalForm,
  DecideForm,
} from "@/components/approvals/approval-forms";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatPaise, paiseToInput } from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { formatDate } from "@/modules/students/format";
import {
  listApprovalPolicies,
  listApprovals,
  type ApprovalView,
} from "@/modules/tasks-approvals/approvals";
import { requireTenant } from "@/modules/tenancy/current";
import {
  cancelApprovalAction,
  decideApprovalAction,
  saveApprovalPolicyAction,
} from "./actions";

export const dynamic = "force-dynamic";

const m = messages.approvals;

/** Shows a field's value the way people read it: rupees for amounts. */
function show(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (key.endsWith("Paise")) return formatPaise(Number(value));
  return String(value);
}

function Changes({ request }: { request: ApprovalView }) {
  const keys = Object.keys(request.proposed).filter(
    (k) => request.proposed[k] !== request.previous[k],
  );
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {keys.map((k) => (
        <li key={k}>
          <span className="font-medium">{k}</span> {m.from}{" "}
          <span className="font-mono">{show(k, request.previous[k])}</span>{" "}
          {m.to}{" "}
          <span className="font-mono">{show(k, request.proposed[k])}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The approvals inbox (Phase 27B). Approvers (`approvals.decide`) see requests in their branches; everyone else sees
 * their own. The owner (`approvals.manage`) also sets which actions need approval.
 */
export default async function ApprovalsPage() {
  const access = await requirePermission("portal.admin.access");
  const timeZone = (await requireTenant()).settings.timezone;
  const db = getDb();
  const decider = can(access, "approvals.decide");
  const [requests, policies] = await Promise.all([
    listApprovals(db, access),
    decider ? listApprovalPolicies(db, access) : Promise.resolve([]),
  ]);
  const pending = requests.filter((r) => r.status === "pending");
  const decided = requests.filter((r) => r.status !== "pending").slice(0, 50);
  const feePolicy = policies.find((p) => p.action === "fee_structure.update");
  const concessionPolicy = policies.find((p) => p.action === "fee_concession");

  const card = (r: ApprovalView) => (
    <li
      key={r.id}
      className="flex flex-col gap-2 rounded-md border border-slate-300 p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold">
          {m.actions[r.action]}
          {r.resourceName ? `: ${r.resourceName}` : ""}
        </span>
        <span className="text-sm">{m.statuses[r.status]}</span>
      </div>
      <p className="text-sm text-slate-700">
        {m.requestedBy
          .replace("{name}", r.requestedByName)
          .replace("{date}", formatDate(r.createdAt, timeZone))}
      </p>
      <Changes request={r} />
      {r.reason ? (
        <p className="text-sm">
          <span className="font-medium">{m.reasonLabel}:</span> {r.reason}
        </p>
      ) : null}
      {r.decidedAt && r.decidedByName ? (
        <p className="text-sm text-slate-700">
          {m.decidedBy
            .replace("{status}", m.statuses[r.status])
            .replace("{name}", r.decidedByName)
            .replace("{date}", formatDate(r.decidedAt, timeZone))}
          {r.decisionNote ? `: ${r.decisionNote}` : ""}
        </p>
      ) : null}
      {r.status === "pending" && r.requestedByUserId === access.userId ? (
        <>
          <p className="text-sm text-slate-700">{m.yours}</p>
          <CancelApprovalForm action={cancelApprovalAction} requestId={r.id} />
        </>
      ) : r.status === "pending" && decider ? (
        <DecideForm action={decideApprovalAction} requestId={r.id} />
      ) : null}
    </li>
  );

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <div>
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="mt-1 text-slate-700">{m.intro}</p>
      </div>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{m.pendingHeading}</h2>
        {pending.length === 0 ? (
          <p>{m.none}</p>
        ) : (
          <ul className="flex flex-col gap-3">{pending.map(card)}</ul>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{m.decidedHeading}</h2>
        {decided.length === 0 ? (
          <p>{m.noneDecided}</p>
        ) : (
          <ul className="flex flex-col gap-3">{decided.map(card)}</ul>
        )}
      </section>
      {can(access, "approvals.manage") && feePolicy ? (
        <section className="flex flex-col gap-3 border-t border-slate-300 pt-4">
          <h2 className="text-xl font-semibold">{m.policyHeading}</h2>
          <p className="text-slate-700">{m.policyIntro}</p>
          <ApprovalPolicyForm
            action={saveApprovalPolicyAction}
            active={feePolicy.active}
            allowSelfApproval={feePolicy.allowSelfApproval}
          />
          {concessionPolicy ? (
            <>
              <h3 className="text-lg font-semibold">
                {messages.concessions.policyHeading}
              </h3>
              <ApprovalPolicyForm
                action={saveApprovalPolicyAction}
                policyAction="fee_concession"
                onLabel={messages.concessions.policyOn}
                active={concessionPolicy.active}
                allowSelfApproval={concessionPolicy.allowSelfApproval}
                limit={
                  concessionPolicy.limitPaise === null
                    ? ""
                    : paiseToInput(concessionPolicy.limitPaise)
                }
              />
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
