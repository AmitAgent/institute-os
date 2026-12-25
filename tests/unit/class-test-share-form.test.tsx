import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  ClassTestShareForm,
  type ClassTestShareState,
} from "@/components/exams/class-test-share-form";
import { ClassTestCard } from "@/components/portal/class-test-card";

const student = {
  admissionNumber: null,
  absent: false,
  messages: 0,
  skipped: [] as string[],
};
const preview: ClassTestShareState = {
  step: "preview",
  who: "all",
  preview: {
    sheetId: "s1",
    fingerprint: "f1",
    students: [
      {
        ...student,
        enrollmentId: "a",
        fullName: "Aarav",
        marks: "45.00",
        state: "new",
        messages: 1,
      },
      {
        ...student,
        enrollmentId: "b",
        fullName: "Bhavna",
        marks: "20.00",
        state: "new",
        skipped: ["opted_out"],
      },
      {
        ...student,
        enrollmentId: "c",
        fullName: "Chirag",
        marks: "30.00",
        state: "already",
      },
    ],
    counts: { share: 2, already: 1, leftOut: 0, messages: 1 },
  },
};

describe("sharing a class test (ADR-0089)", () => {
  it("previews marks, messages and reasons, then confirms exactly what was previewed", async () => {
    const sent: Record<string, FormDataEntryValue>[] = [];
    const action = vi.fn(async (_: ClassTestShareState, form: FormData) => {
      sent.push(Object.fromEntries(form));
      return sent.length === 1
        ? preview
        : ({ step: "done", message: "Shared: 2" } as const);
    });
    render(
      <ClassTestShareForm
        action={action}
        sheetId="s1"
        students={[{ value: "a", label: "Aarav" }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show preview" }));
    const share = await screen.findByRole("button", {
      name: "Share with parents",
    });
    expect(screen.getByText("45")).toBeTruthy();
    expect(
      screen.getByText(/no message will be sent \(opted out\)/),
    ).toBeTruthy();
    expect(screen.getByText("Already shared: Chirag")).toBeTruthy();
    fireEvent.click(share);
    expect(await screen.findByText("Shared: 2")).toBeTruthy();
    expect(sent[1]).toMatchObject({
      sheetId: "s1",
      who: "all",
      fingerprint: "f1",
    });
  });

  it("shows a parent a corrected class test as a correction", () => {
    render(
      <ClassTestCard
        t={{
          shareId: "x",
          enrollmentId: "a",
          examName: "Unit test 1",
          subjectName: "Mathematics",
          absent: false,
          marks: "42",
          maxMarks: "50",
          grade: "A",
          passed: true,
          corrected: true,
          sharedAt: new Date("2026-12-25T06:30:00Z"),
        }}
      />,
    );
    expect(screen.getByText("Class test")).toBeTruthy();
    expect(screen.getByText(/42 \/ 50/)).toBeTruthy();
    expect(screen.getByText(/Corrected mark, 25 Dec 2026/)).toBeTruthy();
  });
});
