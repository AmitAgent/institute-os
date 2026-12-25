import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  ClassTestShareForm,
  type ClassTestShareState,
} from "@/components/exams/class-test-share-form";
import { MarkCorrectionForm } from "@/components/exams/marks-forms";
import { ClassTestCard } from "@/components/portal/class-test-card";

const student = {
  admissionNumber: null,
  absent: false,
  messages: 0,
  skipped: [] as string[],
};
const preview: Extract<ClassTestShareState, { step: "preview" }> = {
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
    noWhatsAppAccount: false,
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

  it("says parents get no WhatsApp message when the institute has no account, and promises none", async () => {
    const off: ClassTestShareState = {
      ...preview,
      preview: {
        ...preview.preview,
        students: preview.preview.students.map((s) => ({
          ...s,
          messages: 0,
          skipped: s.state === "new" ? ["no_whatsapp_account"] : [],
        })),
        counts: { ...preview.preview.counts, messages: 0 },
        noWhatsAppAccount: true,
      },
    };
    render(
      <ClassTestShareForm
        action={async () => off}
        sheetId="s1"
        students={[]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show preview" }));
    expect(
      await screen.findByText(
        /Parents get no WhatsApp message.*still see the marks in the parent portal/,
      ),
    ).toBeTruthy();
    expect(screen.getAllByText(/\(WhatsApp not set up\)/)).toHaveLength(2);
    expect(screen.queryByText(/Messages to send/)).toBeNull();
    // Sharing itself is still offered.
    expect(
      screen.getByRole("button", { name: "Share with parents" }),
    ).toHaveProperty("disabled", false);
  });

  it("shows the refusal beside the marks and keeps what was typed when Absent is ticked too", async () => {
    render(
      <MarkCorrectionForm
        action={async (_, form) => ({
          status: "error",
          message: "Please check the highlighted fields.",
          fieldErrors: { marks: "You ticked Absent and also entered marks." },
          values: Object.fromEntries(form) as Record<string, string>,
        })}
        students={[{ value: "m1", label: "Aarav (45)" }]}
      />,
    );
    fireEvent.change(screen.getByLabelText("Student"), {
      target: { value: "m1" },
    });
    fireEvent.change(screen.getByLabelText("Correct marks"), {
      target: { value: "42" },
    });
    fireEvent.click(screen.getByLabelText("Absent"));
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Added up wrongly" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
    expect(
      await screen.findByText("You ticked Absent and also entered marks."),
    ).toBeTruthy();
    expect(screen.getByLabelText("Correct marks")).toHaveProperty(
      "value",
      "42",
    );
    expect(screen.getByLabelText("Absent")).toHaveProperty("checked", true);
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
