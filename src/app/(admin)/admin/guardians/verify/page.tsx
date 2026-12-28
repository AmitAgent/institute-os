import { GuardianAccess } from "@/components/students/guardian-access";
import { VerifyGuardians } from "@/components/students/verify-guardians";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs } from "@/components/ui/tabs";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { areaOptions, methodOptions } from "@/modules/students/format";
import {
  canOnboardGuardians,
  listGuardianAccess,
} from "@/modules/students/guardian-access";
import {
  canVerifyGuardians,
  listUnverifiedGuardians,
} from "@/modules/students/verify-queue";
import {
  loadAccessAction,
  makeLoginsAction,
  recordAgreementAction,
  sendInvitesAction,
} from "./access-actions";
import { loadUnverifiedAction, verifyGuardiansAction } from "./actions";

const m = messages.verifyGuardians;
const a = messages.guardianAccess;
const PAGE = "/admin/guardians/verify";

/**
 * Many guardians at once, above all after an import: verifying (Phase 109, ADR-0105), then logins, invitations and
 * message permission for the verified ones (Phase 112, ADR-0107).
 */
export default async function VerifyGuardiansPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const access = await requirePermission("guardians.verify");
  const mayOnboard = canOnboardGuardians(access);
  const onAccess = mayOnboard && (await searchParams).view === "access";
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        back={{
          href: "/admin/guardians",
          label: messages.students.guardiansTitle,
        }}
        title={m.title}
        description={onAccess ? a.intro : m.intro}
      />
      {mayOnboard ? (
        <Tabs
          label={a.tabs}
          items={[
            { href: PAGE, label: a.tabVerify, current: !onAccess },
            {
              href: `${PAGE}?view=access`,
              label: a.tabAccess,
              current: onAccess,
            },
          ]}
        />
      ) : null}
      {onAccess ? (
        <GuardianAccess
          first={await listGuardianAccess(getDb(), access)}
          areaOptions={areaOptions}
          load={loadAccessAction}
          makeLogins={makeLoginsAction}
          sendInvites={sendInvitesAction}
          recordAgreement={recordAgreementAction}
        />
      ) : canVerifyGuardians(access) ? (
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
