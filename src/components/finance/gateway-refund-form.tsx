"use client";
import {
  ActionForm,
  type FormAction,
} from "@/components/organisation/action-form";
import { messages } from "@/lib/messages";

const m = messages.onlineAdmin;

/** Put a failed or checked gateway refund back in the queue (Phase 49). The server checks the permission and state. */
export function RequeueGatewayRefundForm({
  action,
  refundId,
}: {
  action: FormAction;
  refundId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.requeue}
      pendingLabel={m.requeueing}
      variant="secondary"
      className="flex flex-col gap-2"
    >
      {() => <input type="hidden" name="refundId" value={refundId} />}
    </ActionForm>
  );
}
