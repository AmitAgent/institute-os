import { VerifyGuardians } from "@/components/students/verify-guardians";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { methodOptions } from "@/modules/students/format";
import {
  canVerifyGuardians,
  listUnverifiedGuardians,
} from "@/modules/students/verify-queue";
import { loadUnverifiedAction, verifyGuardiansAction } from "./actions";

const m = messages.verifyGuardians;

/** Verifying many guardians at once, above all after an import (Phase 109, ADR-0105). */
export default async function VerifyGuardiansPage() {
  const access = await requirePermission("guardians.verify");
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        back={{
          href: "/admin/guardians",
          label: messages.students.guardiansTitle,
        }}
        title={m.title}
        description={m.intro}
      />
      {canVerifyGuardians(access) ? (
        <VerifyGuardians
          first={await listUnverifiedGuardians(getDb(), access)}
          methods={methodOptions}
          load={loadUnverifiedAction}
          verify={verifyGuardiansAction}
        />
      ) : (
        <Alert variant="info">{m.notAllowed}</Alert>
      )}
    </div>
  );
}
