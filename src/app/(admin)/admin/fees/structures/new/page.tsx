import Link from "next/link";
import { FeeStructureForm } from "@/components/finance/fee-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listCourses } from "@/modules/academics-coaching";
import {
  listAcademicYears,
  listPairOptions,
  listSchoolClasses,
} from "@/modules/academics-school";
import { listFeeHeads, scheduleKindOptions } from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { createFeeStructureAction } from "../../actions";

const m = messages.fees;

/**
 * Two steps without client code: choose the branch and program (a GET form), then the rest, with only the classes or
 * courses of that pair offered. The service checks everything again.
 */
export default async function NewFeeStructurePage({
  searchParams,
}: {
  searchParams: Promise<{ pair?: string }>;
}) {
  const access = await requirePermission("fees.configure");
  const { pair: pairParam } = await searchParams;
  const db = getDb();
  const seesAcademics = can(access, "academics.read");
  const [pairs, heads] = await Promise.all([
    seesAcademics ? listPairOptions(db, access) : [],
    listFeeHeads(db, access),
  ]);
  const pair = pairs.find((p) => p.id === pairParam);
  const [years, classes, courses] = pair
    ? await Promise.all([
        listAcademicYears(db, access),
        pair.academicModel === "school"
          ? listSchoolClasses(db, access, { branchProgramId: pair.id })
          : [],
        pair.academicModel === "coaching"
          ? listCourses(db, access, { branchProgramId: pair.id })
          : [],
      ])
    : [[], [], []];

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <Link
        href="/admin/fees"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToFees}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.newStructureTitle}</h1>
        <p className="text-slate-700">{m.newStructureIntro}</p>
      </div>
      {!seesAcademics ? (
        <Alert variant="info">{m.noAcademics}</Alert>
      ) : heads.length === 0 ? (
        <Alert variant="info">{m.noActiveHeads}</Alert>
      ) : pairs.length === 0 ? (
        <Alert variant="info">{m.noPairs}</Alert>
      ) : !pair ? (
        <form
          method="get"
          action="/admin/fees/structures/new"
          className="flex flex-col gap-4"
        >
          <div className="flex flex-col gap-1">
            <label
              htmlFor="new-fee-pair"
              className="text-sm font-medium text-slate-900"
            >
              {m.pairLabel}
            </label>
            <select
              id="new-fee-pair"
              name="pair"
              required
              defaultValue=""
              className="min-h-11 rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900"
            >
              <option value="">{m.choosePair}</option>
              {pairs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.branchName} · {p.programName}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex min-h-11 w-fit items-center rounded-md bg-indigo-700 px-4 font-medium text-white hover:bg-indigo-800"
          >
            {m.continue}
          </button>
        </form>
      ) : (
        <>
          <p>
            <span className="font-medium">
              {pair.branchName} · {pair.programName}
            </span>{" "}
            <Link href="/admin/fees/structures/new" className="underline">
              {m.changePair}
            </Link>
          </p>
          <FeeStructureForm
            action={createFeeStructureAction}
            branchProgramId={pair.id}
            heads={heads.map((h) => ({ value: h.id, label: h.name }))}
            years={years
              .filter((y) => !y.archivedAt)
              .map((y) => ({ value: y.id, label: y.name }))}
            classes={classes.map((c) => ({ value: c.id, label: c.name }))}
            courses={courses.map((c) => ({ value: c.id, label: c.name }))}
            scheduleKinds={scheduleKindOptions}
          />
        </>
      )}
    </div>
  );
}
