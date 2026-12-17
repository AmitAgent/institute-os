import Link from "next/link";
import { RefundList } from "@/components/finance/money-parts";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listRefunds } from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { requireTenant } from "@/modules/tenancy/current";
import { cancelRefundAction, decideRefundAction } from "../money-actions";

export const dynamic = "force-dynamic";

const m = messages.moneyOut;

/** Refunds in the person's branches, those waiting for a decision first (Phase 42). */
export default async function RefundsPage() {
  const access = await requirePermission("fees.read");
  const tenant = await requireTenant();
  const refunds = await listRefunds(getDb(), access);
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Link
        href="/admin/fees"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {messages.fees.title}
      </Link>
      <h1 className="text-2xl font-semibold">{m.refundsQueue}</h1>
      <p className="text-slate-700">{m.refundsQueueIntro}</p>
      <RefundList
        refunds={refunds}
        timeZone={tenant.settings.timezone}
        userId={access.userId}
        canDecide={can(access, "fees.refund_approve")}
        canRequest={can(access, "fees.refund")}
        decideAction={decideRefundAction}
        cancelAction={cancelRefundAction}
        showStudent
      />
    </div>
  );
}
