// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ReviewQueue } from "@/components/exams/review-queue";
import {
  groupReviewQueue,
  reviewGroups,
} from "@/modules/examinations/review-groups";
import type { ReviewItem } from "@/modules/examinations/workflow";

afterEach(cleanup);

let n = 0;
const sheet = (
  examName: string,
  groupLabel: string,
  subjectName: string,
  status: "submitted" | "in_review" = "submitted",
  branchName = "Main",
): ReviewItem => ({
  sheetId: `s${++n}`,
  status,
  examName,
  subjectName,
  groupKey: `section:${branchName}:${groupLabel}`,
  groupLabel,
  branchName,
  submittedAt: null,
});
const queue = [
  sheet("Unit Test 2", "Room 10 A", "Science"),
  sheet("Weekly test", "Room 2 A", "Hindi", "in_review"),
  sheet("Unit  test 2", "Room 2 A", "Maths", "in_review"),
  sheet("Unit Test 2", "Room 2 A", "English"),
];

describe("groupReviewQueue", () => {
  it("puts the sheets of every class under one examination name", () => {
    expect(
      groupReviewQueue(queue).map((e) => [
        e.name,
        e.toApprove,
        e.toPublish,
        e.sheets.map((s) => `${s.groupLabel} ${s.subjectName}`),
      ]),
    ).toEqual([
      [
        "Unit Test 2",
        2,
        1,
        ["Room 2 A English", "Room 2 A Maths", "Room 10 A Science"],
      ],
      ["Weekly test", 0, 1, ["Room 2 A Hindi"]],
    ]);
  });
  it("filters by class and by status", () => {
    const names = (f: Parameters<typeof groupReviewQueue>[1]) =>
      groupReviewQueue(queue, f).map((e) => `${e.name} ${e.sheets.length}`);
    expect(names({ group: "section:Main:Room 2 A" })).toEqual([
      "Weekly test 1",
      "Unit  test 2 2",
    ]);
    expect(names({ status: "submitted" })).toEqual(["Unit Test 2 2"]);
    expect(
      names({ group: "section:Main:Room 10 A", status: "in_review" }),
    ).toEqual([]);
  });
  it("names the branch only where two classes share a name", () => {
    expect(
      reviewGroups([
        ...queue,
        sheet("Unit Test 2", "Room 2 A", "Maths", "submitted", "South"),
      ]).map((g) => g.label),
    ).toEqual(["Room 2 A · Main", "Room 2 A · South", "Room 10 A"]);
  });
});

describe("ReviewQueue", () => {
  it("shows one closed line for each examination, and the filters", () => {
    render(<ReviewQueue queue={queue} filter={{}} />);
    const line = screen.getByText("Unit Test 2 — 3 sheets waiting");
    expect(line.closest("details")!.open).toBe(false);
    expect(screen.getByText("Weekly test — 1 sheet waiting")).toBeTruthy();
    expect(screen.getByText("2 to approve · 1 to publish")).toBeTruthy();
    expect(
      within(screen.getByLabelText("Class or batch"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["All classes and batches", "Room 2 A", "Room 10 A"]);
    expect(screen.queryByText("Clear")).toBeNull();
  });
  it("a filter opens what it finds; an old choice is ignored", () => {
    const { rerender } = render(
      <ReviewQueue queue={queue} filter={{ status: "in_review" }} />,
    );
    expect(
      screen
        .getByText(/1 sheet waiting/, { selector: "li:first-child span" })
        .closest("details")!.open,
    ).toBe(true);
    expect(screen.getByText("Clear")).toBeTruthy();
    rerender(<ReviewQueue queue={queue} filter={{ group: "section:gone" }} />);
    expect(screen.getByText("Unit Test 2 — 3 sheets waiting")).toBeTruthy();
    rerender(<ReviewQueue queue={[]} filter={{ group: "section:gone" }} />);
    expect(screen.getByText("Nothing is waiting.")).toBeTruthy();
  });
});
