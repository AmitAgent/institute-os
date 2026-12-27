import { createLearningItem } from "@/modules/learning/items";
import { createNoticeDraft, publishNotice } from "@/modules/communications";
import { getStorage } from "@/integrations/storage";
import { DEMO_TODAY } from "./env";
import { simplePdf } from "./pdf";
import {
  addDays,
  at,
  chance,
  db,
  eachLimit,
  handle,
  isSchoolDay,
  loadWorld,
  part,
  pick,
  q,
  reseed,
  rnd,
} from "./lib";
import { CLASSES } from "./plan";

const WORK: Record<string, [string, string][]> = {
  Hindi: [
    ["सुलेख एक पृष्ठ", "पाठ का एक पृष्ठ सुंदर लिखावट में लिखें।"],
    ["कविता याद करें", "पढ़ी हुई कविता याद करें और घर पर सुनाएँ।"],
    ["शब्द अर्थ", "पाठ के दस कठिन शब्दों के अर्थ कॉपी में लिखें।"],
    ["पाँच वाक्य", "“मेरा परिवार” पर पाँच वाक्य लिखें।"],
  ],
  English: [
    [
      "Read and answer",
      "Read the chapter once and answer questions 1 to 5 in your notebook.",
    ],
    [
      "Five new words",
      "Write five new words from the lesson and use each in a sentence.",
    ],
    ["Handwriting page", "Write one page in neat handwriting."],
    ["Short paragraph", "Write a paragraph on “My school”."],
  ],
  Mathematics: [
    [
      "Exercise practice",
      "Solve questions 1 to 10 of today's exercise. Show every step.",
    ],
    ["Tables", "Write and learn the tables we did in class."],
    ["Word problems", "Solve the five word problems written on the board."],
    ["Revision sheet", "Finish the revision questions of this unit."],
  ],
  Surroundings: [
    [
      "Talk at home",
      "Tell your family the names of five things you saw on the way to school.",
    ],
    ["Draw and name", "Draw two animals you know and say their names."],
  ],
  EVS: [
    ["Look around you", "Write the names of five plants near your home."],
    ["Water diary", "Note where your family uses water in one day."],
  ],
  Science: [
    ["Diagram", "Draw and label the diagram from today's lesson."],
    ["Short answers", "Answer the back exercise questions 1 to 6."],
    [
      "Observe and write",
      "Do the small activity from the chapter and write what you saw.",
    ],
  ],
  "Social Science": [
    ["Map work", "Mark the places from the lesson on an outline map of India."],
    ["Short notes", "Write short notes on three topics from the chapter."],
  ],
  Drawing: [
    ["Colour the picture", "Draw and colour a rainy day."],
    ["Poster", "Make a poster for a clean school."],
  ],
  "Computer Science": [
    ["Label the parts", "Draw a computer and label its parts."],
    ["Typing words", "Write what each key we learnt does."],
  ],
};
async function main() {
  await at("2026-04-02", "14:00");
  const w = await loadWorld();
  reseed(404);
  const guardianUser = new Map(
    (
      await q<{ s: string; u: string }>(
        `select sg.student_id s, m.user_id u from student_guardians sg join guardians g on g.id=sg.guardian_id join tenant_memberships m on m.id=g.membership_id`,
      )
    ).map((r) => [r.s, r.u]),
  );
  const studentUser = new Map(
    (
      await q<{ s: string; u: string }>(
        `select s.id s, m.user_id u from students s join tenant_memberships m on m.id=s.membership_id`,
      )
    ).map((r) => [r.s, r.u]),
  );
  const steady = new Map(
    w.pupils.map((p) => [p.enrollmentId, 0.55 + rnd() * 0.45]),
  );
  type Item = {
    id: string;
    klass: string;
    subjectId: string;
    teacher: string;
    day: string;
    due: string;
  };
  const items: Item[] = [];

  await part("homework for every class, April to August", async () => {
    let n = 0;
    for (let day = "2026-04-06"; day <= DEMO_TODAY; day = addDays(day, 1)) {
      if (!isSchoolDay(day)) continue;
      n++;
      await at(day, day === DEMO_TODAY ? "09:00" : "13:30");
      await eachLimit(
        CLASSES.map((k, i) => ({ k, i })),
        13,
        async ({ k, i }) => {
          // Each class gets work about every third day, and on each of the last days of the demo.
          if (day < "2026-08-17" && (n + i) % 3 !== 0) return;
          const c = w.klass(k);
          const can = Object.keys(WORK).filter((s) => c.subjects[s]);
          const s = can[(n * 5 + i * 3) % can.length]!;
          const [title, body] = WORK[s]![(n + i) % WORK[s]!.length]!;
          const teacher = w.teacherOf(k, s);
          const due = addDays(
            day,
            day > "2026-05-28" && day < "2026-06-01" ? 32 : (n % 2) + 1,
          );
          const { id } = await createLearningItem(db, getStorage(), teacher, {
            kind: "homework",
            title: `${s}: ${title}`,
            body,
            dueOn: due,
            subjectId: c.subjects[s]!,
            groups: [{ sectionId: c.sectionId }],
            publish: true,
          });
          items.push({
            id,
            klass: k,
            subjectId: c.subjects[s]!,
            teacher: teacher.userId,
            day,
            due,
          });
        },
      );
    }
    const draft = w.teacherOf("Class 10", "Mathematics");
    await createLearningItem(db, getStorage(), draft, {
      kind: "homework",
      title: "Mathematics: Trigonometry practice (draft)",
      body: "Questions 1 to 12.",
      dueOn: addDays(DEMO_TODAY, 4),
      subjectId: w.klass("Class 10").subjects.Mathematics!,
      groups: [{ sectionId: w.klass("Class 10").sectionId }],
      publish: false,
    });
  });

  await part("homework handed in on time, late, pending, excused", async () => {
    const rows: Record<string, unknown>[] = [];
    const later: Record<string, unknown>[] = [];
    for (const it of items)
      for (const p of w.inClass(it.klass)) {
        const s = steady.get(p.enrollmentId)!;
        const small = CLASSES.indexOf(it.klass) < 6;
        const r = rnd();
        const by = small
          ? guardianUser.get(p.studentId)!
          : studentUser.get(p.studentId)!;
        const source = small ? "guardian_submitted" : "student_submitted";
        const base = {
          e: p.enrollmentId,
          s: p.studentId,
          i: it.id,
          sub: it.subjectId,
          d: it.day,
          note: "",
          c: "",
          x: null as string | null,
        };
        if (r < s * 0.86) {
          const dueSoon = it.due >= DEMO_TODAY;
          if (dueSoon && chance(0.55)) continue;
          const on = it.due > DEMO_TODAY ? it.day : it.due;
          rows.push({
            ...base,
            st: "submitted",
            src: source,
            by,
            t: `${on}T${on === DEMO_TODAY ? "07" : "18"}:${10 + Math.floor(rnd() * 49)}:00+05:30`,
            note: chance(0.1)
              ? pick([
                  "Done in the notebook",
                  "Completed with some help",
                  "Finished all questions",
                ])
              : "",
          });
          if (addDays(it.due, 3) < DEMO_TODAY && chance(0.8))
            later.push({
              e: p.enrollmentId,
              i: it.id,
              by: it.teacher,
              st: chance(0.05) ? "demonstrated_difficulty" : "reviewed",
              t: `${addDays(it.due, 2)}T14:00:00+05:30`,
              c: chance(0.3)
                ? pick([
                    "Good work, neat writing.",
                    "Well done. Check question 4 again.",
                    "Correct. Show the steps clearly next time.",
                    "Very good improvement.",
                  ])
                : "",
            });
        } else if (r < s * 0.86 + 0.1) {
          const on = addDays(it.due, 1 + Math.floor(rnd() * 3));
          if (on >= DEMO_TODAY) continue;
          rows.push({
            ...base,
            st: "submitted",
            src: source,
            by,
            t: `${on}T19:30:00+05:30`,
            note: "Sorry, handed in late",
          });
          later.push({
            e: p.enrollmentId,
            i: it.id,
            by: it.teacher,
            st: "reviewed",
            t: `${addDays(on, 1) >= DEMO_TODAY ? "2026-08-23" : addDays(on, 1)}T14:00:00+05:30`,
            c: "Handed in late. Please finish on the day next time.",
          });
        } else if (it.due < DEMO_TODAY && r < 0.965)
          rows.push({
            ...base,
            st: chance(0.6) ? "pending" : "not_attempted",
            src: "teacher_entered_paper",
            by: it.teacher,
            t: `${it.due}T14:10:00+05:30`,
          });
        else if (it.due < DEMO_TODAY)
          rows.push({
            ...base,
            st: "excused",
            src: "teacher_entered_paper",
            by: it.teacher,
            t: `${it.due}T14:10:00+05:30`,
            x: pick([
              "Unwell that day",
              "Family function",
              "On approved leave",
            ]),
          });
      }
    await at(DEMO_TODAY, "09:10");
    for (let i = 0; i < rows.length; i += 5000)
      await q(
        `insert into student_activity_records (tenant_id, student_id, enrollment_id, kind, learning_item_id, subject_id, assigned_on, status, source, note, excused_reason, status_changed_by_user_id, status_changed_at, created_at)
        select $1, (r->>'s')::uuid, (r->>'e')::uuid, 'homework', (r->>'i')::uuid, (r->>'sub')::uuid, (r->>'d')::date, r->>'st', r->>'src', r->>'note', r->>'x', (r->>'by')::uuid, (r->>'t')::timestamptz, (r->>'t')::timestamptz
        from jsonb_array_elements($2::jsonb) r`,
        [w.tenantId, JSON.stringify(rows.slice(i, i + 5000))],
      );
    await q("analyze student_activity_records");
    for (let i = 0; i < later.length; i += 5000)
      await q(
        `update student_activity_records a set status=r->>'st', teacher_comment=r->>'c', status_changed_by_user_id=(r->>'by')::uuid, status_changed_at=(r->>'t')::timestamptz, version=a.version+1
        from jsonb_array_elements($2::jsonb) r where a.tenant_id=$1 and a.enrollment_id=(r->>'e')::uuid and a.learning_item_id=(r->>'i')::uuid`,
        [w.tenantId, JSON.stringify(later.slice(i, i + 5000))],
      );
    console.log(
      `     ${items.length} homework items, ${rows.length} hand-in records, ${later.length} reviewed`,
    );
  });

  await part("study material files", async () => {
    await at("2026-08-12", "14:00");
    for (const [k, s, title] of [
      ["Class 10", "Mathematics", "Formula sheet"],
      ["Class 10", "Science", "Light: revision notes"],
      ["Class 9", "Science", "Practical file index"],
      ["Class 5", "EVS", "Water cycle notes"],
      ["Class 8", "Social Science", "Map practice sheet"],
      ["Class 1", "Drawing", "Shapes to colour"],
      ["Nursery", "English", "Letters A to E"],
    ] as const) {
      const c = w.klass(k);
      await createLearningItem(
        db,
        getStorage(),
        w.teacherOf(k, s),
        {
          kind: "resource",
          title: `${s}: ${title}`,
          body: "Download and keep it with your notebook.",
          subjectId: c.subjects[s]!,
          groups: [{ sectionId: c.sectionId }],
          publish: true,
        },
        {
          name: `${title.toLowerCase().replace(/[^a-z]+/g, "-")}.pdf`,
          bytes: await simplePdf(`${k} ${s}: ${title}`),
        },
      );
    }
  });

  await part("notices", async () => {
    type A = { scope: "institute" } | { scope: "class"; targetId: string };
    const all: A[] = [{ scope: "institute" }];
    const cl = (...ks: string[]): A[] =>
      ks.map((k) => ({ scope: "class", targetId: w.klass(k).classId }));
    const list: [string, string, string, A[], string?][] = [
      [
        "2026-04-01",
        "Welcome to the 2026-27 session",
        "School starts at 8:15 am, Monday to Saturday. Please send your child with the timetable of the day, water and tiffin.",
        all,
      ],
      [
        "2026-04-10",
        "Fee due date",
        "Fees are due on the 10th of every month. You can see your bill and receipts on the parent site.",
        all,
      ],
      [
        "2026-04-13",
        "Holiday on 14 April",
        "School is closed for Dr Ambedkar Jayanti.",
        all,
      ],
      [
        "2026-05-08",
        "Unit Test 1 from 18 May",
        "The date sheet is on the results page. Please help your child revise a little every day.",
        all,
      ],
      [
        "2026-05-29",
        "Summer holidays 1 to 30 June",
        "School reopens on Wednesday 1 July. Holiday homework is on the homework page.",
        all,
      ],
      [
        "2026-07-10",
        "First Term Examination, 20 to 25 July",
        "School timings stay the same. Children must bring their own geometry box.",
        all,
      ],
      [
        "2026-07-16",
        "Class 10 extra classes",
        "Extra Mathematics and Science classes run on Saturdays until the pre-board.",
        cl("Class 10"),
      ],
      [
        "2026-08-05",
        "Vaccination camp, Nursery to UKG",
        "A government health team visits on 12 August. Please send the vaccination card.",
        cl("Nursery", "LKG", "UKG"),
      ],
      [
        "2026-08-13",
        "Independence Day programme",
        "Flag hoisting is at 8:00 am on 15 August. Parents are welcome.",
        all,
      ],
      [
        "2026-08-20",
        "Parent-teacher meeting on 29 August",
        "Please book a time on the Meetings page.",
        all,
      ],
      [
        "2026-08-22",
        "Drawing competition",
        "Classes 1 to 5: bring colours on Thursday. The theme is “My village”.",
        cl("Class 1", "Class 2", "Class 3", "Class 4", "Class 5"),
      ],
    ];
    for (const [day, title, body, audiences, expiresAt] of list) {
      await at(day, "15:00");
      const { id } = await createNoticeDraft(db, w.ctx.principal, {
        title,
        body,
        audiences,
        expiresAt,
      } as never);
      await publishNotice(db, w.ctx.principal, id);
    }
    await at(DEMO_TODAY, "09:20");
    await createNoticeDraft(db, w.ctx.principal, {
      title: "Raksha Bandhan holiday (draft)",
      body: "School is closed on Friday 28 August.",
      audiences: all,
    } as never);
  });
  await handle.pool.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
