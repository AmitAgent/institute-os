import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messages } from "@/lib/messages";
import {
  AlreadyAssignedError,
  AssignmentEnrollmentNotActiveError,
  AssignmentEnrollmentNotFoundError,
  AssignmentMismatchError,
  AssignmentNotFoundError,
  CoachingArchivedError,
  CoachingNotFoundError,
  CourseArchivedParentError,
} from "@/modules/academics-coaching/errors";
import { BatchFullError } from "@/modules/academics-coaching/seats";

vi.mock("server-only", () => ({}));

const read = (p: string) => readFileSync(p, "utf8");
const ACTIONS = "src/app/(admin)/admin/students/batch-assignment-actions.ts";

describe("batch assignment actions (Phase 13B.3)", () => {
  const source = read(ACTIONS);
  const names = [...source.matchAll(/export async function (\w+)/g)].map(
    (m) => m[1]!,
  );

  it("are the three thin actions and nothing else", () => {
    expect(names).toEqual([
      "assignBatchAction",
      "moveBatchAction",
      "endBatchAction",
    ]);
    expect(source.startsWith('"use server"')).toBe(true);
  });
  it("check enrollments.manage before anything else", () => {
    for (const name of names) {
      const body = source.slice(source.indexOf(`function ${name}`));
      const first = body.indexOf("requirePermission(");
      expect(first, name).toBeGreaterThan(-1);
      expect(body.slice(0, first), name).not.toMatch(/form\.get|text\(form/);
      expect(body.slice(first, first + 60), name).toContain(
        '"enrollments.manage"',
      );
    }
  });
  it("never take the institute, the person, the course, the branch or the program from the form", () => {
    expect(source).not.toMatch(
      /["'](tenantId|userId|courseId|branchId|branchProgramId|programId)["']/,
    );
  });
  it("send every failure through the safe message mapping and never log", () => {
    expect(source.match(/academicsFailureState\(error, form\)/g)).toHaveLength(
      3,
    );
    expect(source).not.toMatch(/console\.\w+\(/);
  });
  it("refresh the screens after a change", () => {
    expect(source.match(/revalidatePath\("\/admin", "layout"\)/g)).toHaveLength(
      3,
    );
  });
});

describe("new assignment services", () => {
  const source = read("src/modules/academics-coaching/assignments.ts");
  for (const name of ["listAssignableBatches", "listBatchRoster"]) {
    it(`${name} checks permissions first and the branch scope`, () => {
      const body = source.slice(source.indexOf(`function ${name}`));
      expect(body.slice(0, 300)).toMatch(/assertCan\(context, "/);
      expect(body.slice(0, 1800)).toMatch(/branchVisibility\(context,/);
    });
  }
  it("never take the institute from input and never delete", () => {
    expect(source).not.toMatch(/input\.tenantId|data\.tenantId/);
    expect(source).not.toMatch(/\.delete\(/);
  });
});

describe("failure messages for assignments", () => {
  afterEach(() => vi.restoreAllMocks());

  const known = [
    new AlreadyAssignedError(),
    new AssignmentEnrollmentNotActiveError(),
    new AssignmentEnrollmentNotFoundError(),
    new AssignmentMismatchError(),
    new AssignmentNotFoundError(),
    new BatchFullError(),
    new CoachingNotFoundError("batch"),
    new CoachingArchivedError("batch"),
    new CourseArchivedParentError(),
  ];

  it("shows each known problem with its own message, not the generic one", async () => {
    const { academicsFailureState } =
      await import("@/app/(admin)/admin/academics/failure");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const error of known) {
      const state = academicsFailureState(error);
      expect(state, error.name).toMatchObject({
        status: "error",
        message: error.message,
      });
      expect(JSON.stringify(state), error.name).not.toMatch(/went wrong/);
    }
    expect(spy).not.toHaveBeenCalled();
  });
  it("shows an unexpected error as a generic message and logs only its kind", async () => {
    const { academicsFailureState } =
      await import("@/app/(admin)/admin/academics/failure");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const secret = new Error("insert ... values ('Asha Verma', '9876543210')");
    const state = academicsFailureState(secret);
    expect(state).toMatchObject({
      status: "error",
      message: "Something went wrong. Please try again.",
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(spy.mock.calls)).not.toMatch(/Asha|9876543210/);
  });
});

describe("batch strings", () => {
  const m = messages.coaching;
  it("the option label has the three slots the page fills", () => {
    for (const slot of ["{batch}", "{course}", "{seats}"]) {
      expect(m.batchOption).toContain(slot);
    }
  });
  it("the seat text has the slots the page fills", () => {
    expect(m.batchSeatsFree).toContain("{free}");
    expect(m.batchSeatsFree).toContain("{capacity}");
  });
  it("every success message is different, so the person can tell them apart", () => {
    const set = new Set([
      m.batchAssigned,
      m.batchAlready,
      m.batchMoved,
      m.batchEnded,
      m.batchEndedNothing,
    ]);
    expect(set.size).toBe(5);
  });
  it("hints tell people not to type names or phone numbers", () => {
    expect(m.batchReasonHint).toMatch(/names or phone numbers/);
    expect(m.batchRemoveReasonHint).toMatch(/names or phone numbers/);
  });
});
