import { ButtonForm } from "@/components/exams/exam-forms";
import {
  ClassTestShareForm,
  WithdrawClassTestForm,
} from "@/components/exams/class-test-share-form";
import { MarkCorrectionForm } from "@/components/exams/marks-forms";
import { Alert } from "@/components/ui/alert";
import { messages } from "@/lib/messages";
import {
  ClassTestShareError,
  type MarkSheetView,
  type SheetShareView,
} from "@/modules/examinations";
import { correctMarkAction } from "../../actions";
import {
  allowClassTestAgainAction,
  shareClassTestAction,
  withdrawClassTestAction,
} from "../../class-test-share-actions";

const m = messages.classTestShare;

/** The sharing part of a class test's mark sheet (ADR-0089): the teacher shares, the owner or principal withdraws. */
export function SharePanel({
  view,
  share,
  when,
  markLabel,
}: {
  view: MarkSheetView;
  share: SheetShareView;
  when: (value: Date) => string;
  markLabel: (absent: boolean, marks: string | null) => string;
}) {
  const visible = share.students.filter((s) => s.state === "already");
  const anyShared = share.students.some(
    (s) => s.state === "already" || s.state === "withdrawn",
  );
  const correctable = new Set(share.correctable);
  const option = (s: { enrollmentId: string; fullName: string }) => ({
    value: s.enrollmentId,
    label: s.fullName,
  });
  return (
    <section aria-labelledby="share" className="flex flex-col gap-4">
      <h2 id="share" className="text-lg font-semibold">
        {m.heading}
      </h2>
      <p className="text-slate-700">{m.intro}</p>
      {share.released ? <Alert variant="info">{m.released}</Alert> : null}
      {share.canShare ? (
        <ClassTestShareForm
          action={shareClassTestAction}
          sheetId={view.id}
          students={share.students.map(option)}
        />
      ) : share.blocked && share.blocked !== "released" ? (
        <Alert variant="info">
          {new ClassTestShareError(share.blocked).message}
        </Alert>
      ) : null}
      {anyShared && !share.released ? (
        <div className="flex flex-col gap-2">
          <h3 className="font-medium">{m.statusHeading}</h3>
          <ul className="flex flex-col gap-1">
            {share.students.map((s) => (
              <li key={s.enrollmentId} className="text-wrap-name">
                {s.fullName}:{" "}
                {s.sharedAt
                  ? (s.corrected ? m.statusCorrected : m.statusShared).replace(
                      "{date}",
                      when(s.sharedAt),
                    )
                  : s.state === "withdrawn"
                    ? m.statusWithdrawn
                    : m.statusNone}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {correctable.size > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className="font-medium">{m.correctHeading}</h3>
          <p className="text-slate-700">{m.correctIntro}</p>
          <MarkCorrectionForm
            action={correctMarkAction}
            students={view.lines
              .filter((l) => l.markId && correctable.has(l.markId))
              .map((l) => ({
                value: l.markId!,
                label: `${l.fullName} (${markLabel(l.absent, l.marks)})`,
              }))}
          />
        </div>
      ) : null}
      {share.canWithdraw && visible.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className="font-medium">{m.withdrawHeading}</h3>
          <p className="text-slate-700">{m.withdrawIntro}</p>
          <WithdrawClassTestForm
            action={withdrawClassTestAction}
            sheetId={view.id}
            students={visible.map(option)}
          />
        </div>
      ) : null}
      {share.canWithdraw && share.hasWithdrawn && !share.released ? (
        <ButtonForm
          action={allowClassTestAgainAction}
          hidden={{ sheetId: view.id }}
          label={m.allowAgain}
          pendingLabel={m.working}
        />
      ) : null}
    </section>
  );
}
