import {
  addPaper,
  approveMarkSheet,
  createExamination,
  createGradeScale,
  correctMark,
  openMarkSheet,
  publishMarkSheet,
  saveDraftMarks,
  saveResultSettings,
  submitMarkSheet,
  previewDistribution,
  sendDistribution,
} from "@/modules/examinations";
import {
  previewClassTestShare,
  shareClassTest,
} from "@/modules/examinations/class-test-shares";
import {
  cardInstitute,
  createReportCardTemplate,
  generateReportCards,
  saveReportCardRemark,
} from "@/modules/examinations/report-cards";
import { getStorage } from "@/integrations/storage";
import { DEMO_TODAY } from "./env";
import {
  addDays,
  at,
  db,
  eachLimit,
  handle,
  loadWorld,
  part,
  pick,
  q,
  reseed,
  rnd,
} from "./lib";
import { CLASSES } from "./plan";

const papersOf = (k: string) => {
  const n = CLASSES.indexOf(k) - 2;
  return n <= 0
    ? ["Hindi", "English", "Mathematics", "Surroundings", "Drawing"]
    : n <= 5
      ? [
          "Hindi",
          "English",
          "Mathematics",
          "EVS",
          "Computer Science",
          "Drawing",
        ]
      : [
          "Hindi",
          "English",
          "Mathematics",
          "Science",
          "Social Science",
          "Computer Science",
          "Drawing",
        ];
};
async function main() {
  await at("2026-04-02", "10:00");
  const w = await loadWorld();
  const { owner, principal, coordinator } = w.ctx;
  reseed(909);
  const ability = new Map(
    w.pupils.map((p) => [p.enrollmentId, 0.42 + rnd() * 0.52]),
  );
  const [year] = await q<{ id: string }>(
    "select id from academic_years where tenant_id=$1",
    [w.tenantId],
  );
  const scale = await createGradeScale(db, owner, {
    name: "Nine-point scale",
    passPercent: "33",
    bands: [
      ["91", "A1"],
      ["81", "A2"],
      ["71", "B1"],
      ["61", "B2"],
      ["51", "C1"],
      ["41", "C2"],
      ["33", "D"],
      ["0", "E"],
    ].map(([minPercent, grade]) => ({
      minPercent: minPercent!,
      grade: grade!,
    })),
  });
  await saveResultSettings(db, owner, {
    showRanks: true,
    autoNotify: false,
    rules: [],
  });
  const entries = (k: string, max: number, shift = 0) =>
    w.inClass(k).map((p) => {
      if (rnd() < 0.025)
        return { enrollmentId: p.enrollmentId, absent: true, marks: null };
      const share = Math.max(
        0.08,
        Math.min(
          1,
          ability.get(p.enrollmentId)! + shift + (rnd() - 0.5) * 0.24,
        ),
      );
      return {
        enrollmentId: p.enrollmentId,
        absent: false,
        marks: String(Math.round(share * max)),
      };
    });
  const exam = async (
    k: string,
    category: string,
    name: string,
    startsOn: string,
    endsOn: string,
    max: number,
    subjects: string[],
    pass = Math.ceil(max * 0.33),
  ) => {
    const { id } = await createExamination(db, principal, {
      kind: "school",
      category,
      name,
      classId: w.klass(k).classId,
      academicYearId: year!.id,
      gradeScaleId: scale.id,
      startsOn,
      endsOn,
    });
    const papers: { id: string; s: string }[] = [];
    for (const [i, s] of subjects.entries()) {
      const heldOn =
        addDays(startsOn, i) > endsOn ? endsOn : addDays(startsOn, i);
      papers.push({
        s,
        id: (
          await addPaper(db, principal, id, {
            subjectId: w.klass(k).subjects[s]!,
            maxMarks: String(max),
            passMarks: String(pass),
            heldOn,
          })
        ).id,
      });
    }
    return { id, papers };
  };
  const sheetFor = (k: string, p: { id: string; s: string }) =>
    openMarkSheet(db, w.teacherOf(k, p.s), p.id, {
      sectionId: w.klass(k).sectionId,
    });
  const term = new Map<string, string>(),
    ut1 = new Map<string, string>();

  for (const [
    name,
    category,
    made,
    from,
    to,
    marked,
    published,
    max,
    shift,
    keep,
  ] of [
    [
      "Unit Test 1",
      "unit_test",
      "2026-05-08",
      "2026-05-18",
      "2026-05-23",
      "2026-05-26",
      "2026-05-29",
      40,
      0,
      ut1,
    ],
    [
      "First Term Examination",
      "term",
      "2026-07-06",
      "2026-07-20",
      "2026-07-25",
      "2026-07-30",
      "2026-08-03",
      80,
      0.02,
      term,
    ],
  ] as const)
    await part(
      `${name}: all classes, marks, approval, publishing`,
      async () => {
        const made_: { k: string; e: Awaited<ReturnType<typeof exam>> }[] = [];
        await at(made, "11:00");
        for (const k of CLASSES)
          made_.push({
            k,
            e: await exam(k, category, name, from, to, max, papersOf(k)),
          });
        const sheets: { k: string; id: string }[] = [];
        await at(marked, "15:00");
        await eachLimit(made_, 6, async ({ k, e }) => {
          keep.set(k, e.id);
          for (const p of e.papers) {
            const s = await sheetFor(k, p);
            await submitMarkSheet(
              db,
              w.teacherOf(k, p.s),
              s.id,
              entries(k, max, shift),
            );
            sheets.push({ k, id: s.id });
          }
        });
        await at(addDays(marked, 1), "12:00");
        await eachLimit(sheets, 8, async (s) => {
          await approveMarkSheet(db, coordinator, s.id);
        });
        await at(published, "16:00");
        await eachLimit(CLASSES, 5, async (k) => {
          for (const s of sheets.filter((x) => x.k === k))
            await publishMarkSheet(db, principal, s.id);
        });
      },
    );

  await part("class tests shared with parents by the teacher", async () => {
    for (const [k, s, topic] of [
      ["Class 10", "Mathematics", "Real numbers"],
      ["Class 9", "Science", "Force and motion"],
      ["Class 8", "English", "Tenses"],
      ["Class 5", "Mathematics", "Fractions"],
      ["Class 2", "Hindi", "मात्राएँ"],
      ["Class 6", "Mathematics", "Decimals"],
    ] as const) {
      await at("2026-08-11", "11:00");
      const e = await exam(
        k,
        "unit_test",
        `Class test: ${topic}`,
        "2026-08-12",
        "2026-08-12",
        20,
        [s],
      );
      await at("2026-08-13", "15:00");
      const t = w.teacherOf(k, s);
      const sheet = await sheetFor(k, e.papers[0]!);
      await submitMarkSheet(db, t, sheet.id, entries(k, 20));
      if (k === "Class 6") continue; // Left for you to share.
      const preview = await previewClassTestShare(db, t, {
        sheetId: sheet.id,
        enrollmentIds: null,
      });
      await shareClassTest(db, t, {
        sheetId: sheet.id,
        enrollmentIds: null,
        fingerprint: preview.fingerprint,
      });
    }
  });
  await part("Unit Test 2: marks half way through the office", async () => {
    for (const [i, k] of CLASSES.entries()) {
      await at("2026-08-07", "11:00");
      const e = await exam(
        k,
        "unit_test",
        "Unit Test 2",
        "2026-08-17",
        "2026-08-22",
        40,
        papersOf(k),
      );
      await at(DEMO_TODAY, "09:00");
      for (const [n, p] of e.papers.entries()) {
        const t = w.teacherOf(k, p.s);
        const stage = (i + n) % 5; // 0 not started, 1 half entered, 2 submitted, 3 approved, 4 published
        if (stage === 0) continue;
        const s = await sheetFor(k, p);
        const all = entries(k, 40, 0.03);
        if (stage === 1) {
          await saveDraftMarks(db, t, s.id, all.slice(0, 55));
          continue;
        }
        await submitMarkSheet(db, t, s.id, all);
        if (stage >= 3) await approveMarkSheet(db, coordinator, s.id);
        if (stage === 4) await publishMarkSheet(db, principal, s.id);
      }
    }
  });
  await part("Half-yearly examination planned for September", async () => {
    await at("2026-08-21", "12:00");
    for (const k of CLASSES)
      await exam(
        k,
        "half_yearly",
        "Half-Yearly Examination",
        "2026-09-14",
        "2026-09-22",
        80,
        papersOf(k),
      );
  });
  await part("one corrected mark", async () => {
    await at("2026-08-06", "12:00");
    const [m] = await q<{ id: string; sheet: string }>(
      `select m.id, m.mark_sheet_id sheet from marks m join examination_subjects es on es.id=m.examination_subject_id join examinations e on e.id=es.examination_id where e.id=$1 and m.marks_obtained is not null and m.marks_obtained < 60 order by m.id limit 1`,
      [term.get("Class 10")],
    );
    await correctMark(db, principal, {
      markId: m!.id,
      sheetId: m!.sheet,
      absent: false,
      marks: "61",
      reason: "Question 7 was not added in the total",
    } as never);
  });
  await part("report cards for Class 10 and Class 5", async () => {
    const [t] = await q<Record<string, string>>(
      "select t.id, t.name, s.*, b.* from tenants t join tenant_settings s on s.tenant_id=t.id join tenant_branding b on b.tenant_id=t.id where t.id=$1",
      [w.tenantId],
    );
    const institute = {
      ...cardInstitute({
        name: "Amit Coaching Institute Hansi",
        contact: {
          phone: t!.contact_phone,
          email: t!.contact_email,
          addressLine: t!.address_line,
          city: t!.city,
          state: t!.state,
          postalCode: t!.postal_code,
          countryCode: "IN",
        },
        branding: {
          brandName: t!.brand_name,
          shortName: t!.short_name,
          tagline: t!.tagline,
          logoPath: t!.logo_path,
          primaryColor: t!.primary_color,
          accentColor: t!.accent_color,
        },
        timezone: "Asia/Kolkata",
        settings: { timezone: "Asia/Kolkata" },
      } as never),
    };
    await eachLimit(["Class 10", "Class 5"], 2, async (k) => {
      await at("2026-08-08", "12:00");
      const { id } = await createReportCardTemplate(db, principal, {
        name: `First term report card, ${k}`,
        examinationIds: [ut1.get(k)!, term.get(k)!],
        remarksEnabled: true,
        attendanceFrom: "2026-04-01",
        attendanceTo: "2026-07-31",
      });
      const groupKey = `section:${w.klass(k).sectionId}`;
      for (const p of w.inClass(k).slice(0, 40))
        await saveReportCardRemark(db, w.classTeacherOf(k), {
          key: { templateId: id },
          groupKey,
          enrollmentId: p.enrollmentId,
          remark: pick([
            "Sincere and regular. Keep it up.",
            "Good in class; should write more practice answers.",
            "Participates well. Needs more practice in Mathematics.",
            "Polite and helpful. Should revise daily.",
          ]),
        });
      await generateReportCards(
        db,
        getStorage(),
        principal,
        { key: { templateId: id }, groupKey },
        institute,
      );
    });
  });
  await part("results sent to parents of Class 9 and 10", async () => {
    await at("2026-08-04", "11:00");
    for (const k of ["Class 9", "Class 10"]) {
      const r = await previewDistribution(db, principal, {
        examinationId: term.get(k)!,
        groupKeys: [`section:${w.klass(k).sectionId}`],
      });
      await sendDistribution(db, principal, r.batchId);
    }
  });
  await handle.pool.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
