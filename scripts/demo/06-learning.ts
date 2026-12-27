import {
  addPrerequisite,
  addObjective,
  createReference,
  publishReference,
  authoriseReference,
} from "@/modules/education/curriculum";
import {
  confirmLessonRecord,
  recordLesson,
  reviewLessonRecord,
} from "@/modules/education/lessons";
import {
  addSuggestedBands,
  approveActivity,
  assignActivity,
  createActivity,
  listAgeBands,
  publishActivity,
  setGroupBand,
} from "@/modules/education/activities";
import { enterAttemptsInBulk } from "@/modules/education/practice";
import {
  decideRecommendation,
  proposeInsights,
  recordCheck,
  recordObservation,
  setInsightSettings,
} from "@/modules/education/insights";
import {
  completeIntervention,
  createIntervention,
  recordFollowUp,
  saveHomeTip,
} from "@/modules/education/interventions";
import {
  computeMeasurements,
  createEvaluation,
  createReport,
  enterMeasurement,
  openFeedbackForm,
  startEvaluation,
  submitFeedback,
} from "@/modules/education/impact";
import {
  addSupportStep,
  proposeSupport,
  reviewSupportPath,
  startSupportPath,
} from "@/modules/education/support";
import {
  createCreativeTask,
  recordCreativeResult,
  setChoiceSet,
} from "@/modules/education/experience";
import {
  confirmParentUpdate,
  createParentUpdate,
  saveTypeSetting,
  sendParentUpdate,
} from "@/modules/education/parent-updates";
import { PICTURE_SAMPLES } from "@/modules/education/picture-samples";
import {
  confirmSnapshot,
  listRubrics,
  loadDefaultRubrics,
  saveSnapshot,
  startSnapshot,
} from "@/modules/growth-profile";
import {
  moveMyAttempt,
  myPractice,
  saveMyAnswer,
  startMyPractice,
  submitMyAttempt,
} from "@/modules/student-portal/practice";
import {
  addMyInterest,
  writeMyReflection,
} from "@/modules/student-portal/experience";
import {
  saveMyChildAnswer,
  startMyChildPractice,
  submitMyChildAttempt,
} from "@/modules/parent-portal/practice";
import { scanInstitute } from "@/modules/students/early-warning";
import { DEMO_TODAY } from "./env";
import {
  addDays,
  at,
  chance,
  db,
  eachLimit,
  handle,
  isSchoolDay,
  key,
  loadWorld,
  part,
  pick,
  q,
  reseed,
  rnd,
} from "./lib";
import { CLASSES, slug } from "./plan";

type Q = { p: string; o?: string[]; a: string; h: string; f: string };
const body = (intro: string, qs: Q[]) =>
  `Text: ${intro}\n\n` +
  qs
    .map((x) =>
      [
        `Q: ${x.p}`,
        ...(x.o ?? []).map((o) => `Option: ${o}`),
        ...(/^(True|False)$/.test(x.a) ? ["Type: true_false"] : []),
        `A: ${x.a}`,
        `Hint: ${x.h}`,
        `Feedback: ${x.f}`,
      ].join("\n"),
    )
    .join("\n\n");
const ADD: Q[] = [
  {
    p: "7 + 5 = ___",
    a: "12",
    h: "Make ten first.",
    f: "Make ten first: 7 and 3 make 10, then add the 2 left over.",
  },
  {
    p: "Which is bigger?",
    o: ["18", "81"],
    a: "81",
    h: "Look at the tens.",
    f: "Compare the tens first: 8 tens are more than 1 ten.",
  },
  {
    p: "14 - 6 = ___",
    a: "8",
    h: "Count back.",
    f: "Count back 4 to reach 10, then count back 2 more.",
  },
  {
    p: "10 + 3 is the same as 3 + 10.",
    a: "True",
    h: "Try it with your fingers.",
    f: "The order does not matter when you add; count both ways to see.",
  },
];
const FRAC: Q[] = [
  {
    p: "Which fraction equals 1/2?",
    o: ["2/4", "2/3", "1/4"],
    a: "2/4",
    h: "Fold a strip in half, then again.",
    f: "Multiply the top and the bottom by the same number to keep it equal.",
  },
  {
    p: "3/6 = ___ (simplest form)",
    a: "1/2",
    h: "Divide both by 3.",
    f: "Divide the top and the bottom by the same number until you cannot any more.",
  },
  {
    p: "Which is bigger?",
    o: ["1/3", "1/5"],
    a: "1/3",
    h: "Fewer parts means bigger parts.",
    f: "A whole cut into 3 parts gives bigger parts than one cut into 5.",
  },
  {
    p: "2/2 is the same as one whole.",
    a: "True",
    h: "Think of a roti cut in two.",
    f: "Two halves together make the whole roti, so 2/2 is one whole.",
  },
];
const INT: Q[] = [
  {
    p: "-3 + 5 = ___",
    a: "2",
    h: "Use a number line.",
    f: "Start at -3 on the number line and move 5 steps to the right.",
  },
  {
    p: "Which is smaller?",
    o: ["-7", "-2"],
    a: "-7",
    h: "Think of cold days.",
    f: "On the number line -7 is further left than -2, so it is smaller.",
  },
  {
    p: "4 - 9 = ___",
    a: "-5",
    h: "You cross zero.",
    f: "Move 9 steps left from 4: four steps reach 0 and five more reach -5.",
  },
  {
    p: "(-2) x (-3) = ___",
    a: "6",
    h: "Two minus signs.",
    f: "The product of two negative numbers is positive, so multiply 2 by 3.",
  },
];
const ALG: Q[] = [
  {
    p: "Solve: 2x + 3 = 11. x = ___",
    a: "4",
    h: "Take away 3 first.",
    f: "Subtract 3 from both sides to get 2x = 8, then divide by 2.",
  },
  {
    p: "The HCF of 12 and 18 is",
    o: ["6", "3", "36"],
    a: "6",
    h: "List the factors.",
    f: "List the factors of both numbers and choose the biggest one they share.",
  },
  {
    p: "(a + b)^2 has the middle term",
    o: ["ab", "2ab", "a^2b"],
    a: "2ab",
    h: "Multiply it out.",
    f: "Multiply (a+b)(a+b): ab appears twice, so the middle term is 2ab.",
  },
  {
    p: "The square root of 2 is a rational number.",
    a: "False",
    h: "Can you write it as p/q?",
    f: "It cannot be written as p/q with whole numbers, so it is irrational.",
  },
];
const EVS: Q[] = [
  {
    p: "Which part of a plant takes in water?",
    o: ["Roots", "Flower", "Leaf"],
    a: "Roots",
    h: "It is under the soil.",
    f: "Water is in the soil, so look for the part that grows under the ground.",
  },
  {
    p: "We should drink clean water.",
    a: "True",
    h: "Think about staying well.",
    f: "Dirty water carries germs, so clean water keeps us healthy.",
  },
  {
    p: "Rain comes from ___",
    o: ["Clouds", "Trees"],
    a: "Clouds",
    h: "Look up.",
    f: "Water collects in the clouds and then falls to the ground as rain.",
  },
];
const SCI: Q[] = [
  {
    p: "Light travels in",
    o: ["Straight lines", "Circles"],
    a: "Straight lines",
    h: "Think of a torch.",
    f: "Look at a torch beam in a dark room: it goes straight, not round.",
  },
  {
    p: "The unit of force is",
    o: ["Newton", "Joule", "Watt"],
    a: "Newton",
    h: "Named after a scientist.",
    f: "Joule measures energy and watt measures power; force has its own unit.",
  },
  {
    p: "Glass is transparent.",
    a: "True",
    h: "Can you see through it?",
    f: "You can see clearly through clean glass, so light passes through it.",
  },
  {
    p: "The bouncing back of light is called ___",
    a: "reflection",
    h: "A mirror does it.",
    f: "Bending of light is refraction; bouncing back from a mirror is the other word.",
  },
];
type Set_ = {
  subject: string;
  concept: string;
  title: string;
  body: string;
  answers: { good: string[]; bad: string[] };
  objective: string;
  lang?: "en" | "hi";
};
const setOf = (
  subject: string,
  concept: string,
  qs: Q[],
  bad: string[],
  objective: string,
): Set_ => ({
  subject,
  concept,
  title: `${concept}: practice`,
  body: body(`Practise ${concept.toLowerCase()}. Take your time.`, qs),
  answers: { good: qs.map((x) => x.a), bad },
  objective,
});
function setsFor(k: string): Set_[] {
  const n = CLASSES.indexOf(k) - 2;
  if (n <= 0)
    return PICTURE_SAMPLES.filter((p) => p.stage === k).map((p) => {
      const blocks = p.body.split(/\n\s*\n/).filter((b) => /^Q:/m.test(b));
      const good = blocks.map((b) => /^A: (.*)$/m.exec(b)![1]!);
      const bad = blocks.map(
        (b, i) =>
          [...b.matchAll(/^Option: (.*)$/gm)]
            .map((m) => m[1]!)
            .find((o) => o !== good[i]) ??
          (good[i] === "True" ? "False" : "True"),
      );
      return {
        subject:
          p.language === "hi"
            ? "Hindi"
            : p.stage === "Nursery"
              ? "Surroundings"
              : "Mathematics",
        concept: p.title,
        title: p.title,
        body: p.body,
        answers: { good, bad },
        objective: "Points to the right picture without help",
        lang: p.language,
      };
    });
  if (n <= 2)
    return [
      setOf(
        "Mathematics",
        "Adding within 20",
        ADD,
        ["11", "18", "9", "False"],
        "Adds two numbers up to 20 by making ten",
      ),
      setOf(
        "EVS",
        "Parts of a plant",
        EVS,
        ["Leaf", "False", "Trees"],
        "Names the parts of a plant and what they do",
      ),
    ];
  if (n <= 5)
    return [
      setOf(
        "Mathematics",
        "Equivalent fractions",
        FRAC,
        ["2/3", "3/6", "1/5", "False"],
        "Shows two fractions are equal using strips",
      ),
      setOf(
        "EVS",
        "Water and rain",
        EVS,
        ["Flower", "False", "Trees"],
        "Explains where rain comes from",
      ),
    ];
  return [
    n <= 8
      ? setOf(
          "Mathematics",
          "Integers on a number line",
          INT,
          ["8", "-2", "5", "-6"],
          "Adds and subtracts integers on a number line",
        )
      : setOf(
          "Mathematics",
          "Equations and identities",
          ALG,
          ["7", "3", "ab", "True"],
          "Solves a linear equation and checks the answer",
        ),
    setOf(
      "Science",
      "Reflection of light",
      SCI,
      ["Circles", "Joule", "False", "refraction"],
      "Explains reflection with a ray diagram",
    ),
  ];
}
const conceptId = async (title: string, subjectId: string) =>
  (
    await q<{ id: string }>(
      "select id from concepts where title=$1 and subject_id=$2 order by created_at limit 1",
      [title, subjectId],
    )
  )[0]!.id;

async function main() {
  await at("2026-04-06", "09:00");
  const w = await loadWorld();
  const { owner, principal, coordinator } = w.ctx;
  reseed(606);
  const key_ = (k: string) => `section:${w.klass(k).sectionId}`;
  const sub = (k: string, s: string) => w.klass(k).subjects[s]!;
  const skill = new Map(
    w.pupils.map((p) => [p.enrollmentId, 0.35 + rnd() * 0.6]),
  );
  type Made = Set_ & { k: string; conceptId: string; activityId: string };
  const made: Made[] = [];

  await part("age bands, insight rules and rubrics", async () => {
    await addSuggestedBands(db, owner);
    const bands = await listAgeBands(db, w.tenantId);
    const band = (n: string) => bands.find((b) => b.name === n)!.id;
    for (const [i, k] of CLASSES.entries())
      await setGroupBand(
        db,
        owner,
        key_(k),
        band(
          i < 3
            ? "Pre-primary"
            : i < 8
              ? "Primary"
              : i < 11
                ? "Middle"
                : "Secondary",
        ),
      );
    await setInsightSettings(db, owner, {
      minEvidence: 2,
      retentionCheckDays: 14,
    });
    await loadDefaultRubrics(db, principal);
  });

  await part("lesson records, April to August", async () => {
    const LESSONS: Record<string, string[]> = {
      Mathematics: [
        "Counting and place value",
        "Comparing numbers",
        "Addition with carrying",
        "Subtraction stories",
        "Tables and skip counting",
        "Shapes around us",
        "Reading a bar chart",
      ],
      Science: [
        "States of matter",
        "Parts of a cell",
        "Speed and distance",
        "Reflection of light",
        "Simple circuits",
        "Saving water",
      ],
      EVS: [
        "Food from plants and animals",
        "Parts of a plant",
        "Water and rain",
        "People who help us",
        "Wind and weather",
      ],
      English: [
        "Naming words",
        "Simple present tense",
        "Reading for meaning",
        "Writing a letter",
      ],
      Hindi: ["स्वर और व्यंजन", "संज्ञा", "कविता का भाव", "प्रश्नोत्तर लेखन"],
    };
    const days: string[] = [];
    for (let d = "2026-04-07"; d <= "2026-08-21"; d = addDays(d, 1))
      if (isSchoolDay(d)) days.push(d);
    for (const [n, day] of days.filter((_, i) => i % 3 === 0).entries()) {
      await at(day, "15:00");
      await eachLimit(
        CLASSES.map((k, i) => ({ k, i })),
        7,
        async ({ k, i }) => {
          const can = Object.keys(LESSONS).filter((s) => sub(k, s));
          const s = can[(n + i) % can.length]!;
          const topic =
            LESSONS[s]![
              Math.floor((n * LESSONS[s]!.length) / 34) % LESSONS[s]!.length
            ]!;
          const t = w.teacherOf(k, s);
          const { id } = await recordLesson(db, t, {
            groupKey: key_(k),
            subjectId: sub(k, s),
            taughtOn: day,
            note: `${topic}. Explained with examples from daily life, then questions from the class.`,
            language: s === "Hindi" ? "hi" : "en",
            concepts: [topic],
          });
          if (day < "2026-08-20" || i % 2) await confirmLessonRecord(db, t, id);
          if (n % 9 === 0)
            await reviewLessonRecord(
              db,
              coordinator,
              id,
              "Good, clear lesson." as never,
            ).catch(() => {});
        },
      );
    }
  });

  await part("practice sets, written, approved and published", async () => {
    await at("2026-07-08", "15:00");
    const bands = await listAgeBands(db, w.tenantId);
    for (const [i, k] of CLASSES.entries()) {
      const bandId = bands.find(
        (b) =>
          b.name ===
          (i < 3
            ? "Pre-primary"
            : i < 8
              ? "Primary"
              : i < 11
                ? "Middle"
                : "Secondary"),
      )!.id;
      for (const s of setsFor(k)) {
        const t = w.teacherOf(k, s.subject);
        const { id } = await recordLesson(db, t, {
          groupKey: key_(k),
          subjectId: sub(k, s.subject),
          taughtOn: "2026-07-08",
          note: `${s.concept}: explained with things from daily life, then practised together.`,
          language: "en",
          concepts: [s.concept],
        });
        await confirmLessonRecord(db, t, id);
        const cid = await conceptId(s.concept, sub(k, s.subject));
        await addObjective(db, t, cid, {
          statement: s.objective,
          evidenceType: "oral",
        }).catch(() => {});
        const { id: activityId } = await createActivity(db, t, {
          conceptId: cid,
          type: "question_set",
          bandId,
          language: s.lang ?? "en",
          title: s.title,
          body: s.body,
          offlineAlternative: "Do the same questions in the notebook.",
        });
        await assignActivity(db, t, activityId, key_(k));
        await approveActivity(db, t, activityId);
        await publishActivity(db, t, activityId);
        made.push({ ...s, k, conceptId: cid, activityId });
      }
    }
  });

  await part("practice done: typed in from paper by the teacher", async () => {
    for (const [n, m] of made.entries()) {
      await at(addDays("2026-07-13", n % 12), "15:30");
      const rows = w
        .inClass(m.k)
        .slice(0, 70)
        .filter(() => chance(0.9))
        .map((p) => ({
          enrollmentId: p.enrollmentId,
          responses: m.answers.good.map((g, i) =>
            rnd() < skill.get(p.enrollmentId)! ? g : m.answers.bad[i]!,
          ),
        }));
      await enterAttemptsInBulk(db, w.teacherOf(m.k, m.subject), {
        activityId: m.activityId,
        groupKey: key_(m.k),
        batchKey: `demo-sheet-${n}`,
        rows,
      });
    }
  });
  await part("practice done by students on their own login", async () => {
    await eachLimit(
      made
        .filter((m) => CLASSES.indexOf(m.k) >= 3)
        .flatMap((m, i) =>
          [71, 72, 73, 74, 75, 76, 1, 2, 3].map((r) => ({ m, r, i })),
        ),
      8,
      async ({ m, r }) => {
        const s = await w.as(
          `student.${slug(m.k)}.${String(r).padStart(3, "0")}`,
        );
        const start = await startMyPractice(db, s, m.activityId, key());
        const enr = w.inClass(m.k)[r - 1]!.enrollmentId;
        for (const [i, g] of m.answers.good.entries()) {
          if (r === 76 && i === 2) return; // left half way
          await saveMyAnswer(
            db,
            s,
            start!.attemptId,
            i,
            rnd() < skill.get(enr)! ? g : m.answers.bad[i]!,
          );
        }
        await submitMyAttempt(db, s, start!.attemptId);
        if (r === 1)
          await writeMyReflection(db, s, start!.attemptId, {
            easy: "The first question",
            tricky: "The last one, I had to think",
          });
        if (r <= 3)
          await addMyInterest(
            db,
            s,
            pick(["Cricket", "Kabaddi", "Drawing", "Animals", "Space"]),
          ).catch(() => {});
      },
    );
  });
  await part("practice done by small children with a parent", async () => {
    for (const m of made.filter((x) => CLASSES.indexOf(x.k) < 3))
      for (const r of [1, 2, 3, 4, 5, 6]) {
        const p = w.inClass(m.k)[r - 1]!;
        const [g] = await q<{ email: string }>(
          "select u.email from guardians g join tenant_memberships tm on tm.id=g.membership_id join users u on u.id=tm.user_id where g.id=$1",
          [p.guardianId],
        );
        const parent = await w.as(g!.email.split("@")[0]!);
        const st = await startMyChildPractice(
          db,
          parent,
          p.studentId,
          m.activityId,
          key(),
        );
        if (!st) throw new Error("parent could not start practice");
        for (const [i, a] of m.answers.good.entries())
          await saveMyChildAnswer(
            db,
            parent,
            p.studentId,
            st.attemptId,
            i,
            chance(0.8) ? a : m.answers.bad[i]!,
          );
        await submitMyChildAttempt(db, parent, p.studentId, st.attemptId);
      }
  });
  const C5 = () =>
    made.find((m) => m.k === "Class 5" && m.subject === "Mathematics")!;
  const C10 = () =>
    made.find((m) => m.k === "Class 10" && m.subject === "Mathematics")!;
  await part("checks, observations, insights and next steps", async () => {
    await at("2026-08-10", "15:00");
    for (const m of [
      C5(),
      C10(),
      made.find((x) => x.k === "Class 8" && x.subject === "Science")!,
    ]) {
      const t = w.teacherOf(m.k, m.subject);
      for (const p of w.inClass(m.k).slice(0, 25))
        await recordCheck(db, t, {
          groupKey: key_(m.k),
          conceptId: m.conceptId,
          enrollmentId: p.enrollmentId,
          kind: chance(0.5) ? "explanation_check" : "application_check",
          result:
            rnd() < skill.get(p.enrollmentId)!
              ? "understood"
              : pick(["partly", "not_yet"]),
        });
      for (const p of w.inClass(m.k).slice(0, 8))
        await recordObservation(db, t, {
          groupKey: key_(m.k),
          enrollmentId: p.enrollmentId,
          conceptId: m.conceptId,
          observedOn: "2026-08-10",
          note: pick([
            "Explained the steps to a friend in clear words.",
            "Solved it on the board after one hint.",
            "Asked a good question about the last step.",
          ]),
          result: "understood",
        });
      await proposeInsights(db, t, key_(m.k), m.conceptId);
    }
  });
  await part("extra help groups and follow-ups", async () => {
    for (const [m, n] of [
      [C5(), 6],
      [C10(), 8],
    ] as const) {
      const t = w.teacherOf(m.k, m.subject);
      await at("2026-08-11", "15:30");
      const pupils = [...w.inClass(m.k)]
        .sort((a, b) => skill.get(a.enrollmentId)! - skill.get(b.enrollmentId)!)
        .slice(0, n)
        .map((p) => p.enrollmentId);
      const done = await createIntervention(db, t, {
        groupKey: key_(m.k),
        conceptId: m.conceptId,
        action: "small_group",
        plan: "Fifteen minutes in a small group before lunch, with examples on the board",
        plannedOn: "2026-08-12",
        enrollmentIds: pupils,
      });
      const later = await createIntervention(db, t, {
        groupKey: key_(m.k),
        conceptId: m.conceptId,
        action: "extra_practice",
        plan: "Five extra questions every day this week",
        plannedOn: "2026-08-25",
        followUpOn: "2026-08-31",
        enrollmentIds: pupils.slice(0, 3),
      });
      void later;
      await at("2026-08-12", "15:30");
      await completeIntervention(db, t, done.id, {
        doneOn: "2026-08-12",
        outcomeNote: "Most of the group could do it with one hint.",
        followUpOn: "2026-08-20",
      });
      if (m.k === "Class 5") {
        await at("2026-08-20", "15:30");
        await recordFollowUp(db, t, done.id, {
          note: "Four of six now solve it without help.",
        });
      }
      await saveHomeTip(db, t, {
        conceptId: m.conceptId,
        language: "en",
        tip:
          m.k === "Class 5"
            ? "Fold a roti in half and in half again; ask which part is the same as one half."
            : "Ask your child to explain one solved question aloud.",
      });
    }
  });
  await part("support path for equivalent fractions", async () => {
    await at("2026-08-14", "15:00");
    const m = C5(),
      t = w.teacherOf("Class 5", "Mathematics");
    const pre = await conceptId(
      "Comparing numbers",
      sub("Class 5", "Mathematics"),
    );
    await addPrerequisite(db, t, m.conceptId, {
      prerequisiteId: pre,
      relation: "helps",
    });
    const bandId = (await listAgeBands(db, w.tenantId)).find(
      (b) => b.name === "Primary",
    )!.id;
    const { id: explain } = await createActivity(db, t, {
      conceptId: m.conceptId,
      type: "worked_example",
      bandId,
      language: "en",
      title: "Fractions with a roti",
      body: "Text: A roti cut in 2 and a roti cut in 4.\nStep: Cut one roti in 2 equal parts and take 1.\nStep: Cut another in 4 equal parts and take 2.\nStep: Put them together: both are the same amount.\nAnswer: 1/2 = 2/4",
    });
    const ids = [explain];
    for (const [title, qs] of [
      ["Fractions: easy start", FRAC.slice(0, 2)],
      ["Fractions in the kitchen", FRAC.slice(2)],
    ] as const)
      ids.push(
        (
          await createActivity(db, t, {
            conceptId: m.conceptId,
            type: "question_set",
            bandId,
            language: "en",
            title,
            body: body("Try these.", [...qs]),
          })
        ).id,
      );
    for (const id of ids) {
      await assignActivity(db, t, id, key_("Class 5"));
      await approveActivity(db, t, id);
      await publishActivity(db, t, id);
    }
    const { id: pathId } = await startSupportPath(db, t, m.conceptId);
    await addSupportStep(db, t, {
      pathId,
      kind: "concrete_example",
      activityId: ids[0]!,
      guidance: "Use a real roti or a paper strip.",
    });
    await addSupportStep(db, t, {
      pathId,
      kind: "similar_less_support",
      activityId: ids[1]!,
    });
    await addSupportStep(db, t, {
      pathId,
      kind: "unfamiliar_application",
      activityId: ids[2]!,
    });
    await reviewSupportPath(db, t, pathId);
    await proposeSupport(db, t, {
      groupKey: key_("Class 5"),
      conceptId: m.conceptId,
    });
    await setChoiceSet(db, t, {
      groupKey: key_("Class 5"),
      conceptId: m.conceptId,
      activityIds: [ids[1]!, ids[2]!],
    });
    const { id: taskId } = await createCreativeTask(db, t, {
      groupKey: key_("Class 5"),
      conceptId: m.conceptId,
      kind: "draw",
      title: "Draw equal parts",
      instructions:
        "Draw a roti cut into halves and quarters and colour one half.",
    });
    for (const p of w.inClass("Class 5").slice(0, 20))
      await recordCreativeResult(db, t, {
        groupKey: key_("Class 5"),
        taskId,
        enrollmentId: p.enrollmentId,
        result: chance(0.85) ? "reviewed" : "not_attempted",
        comment: chance(0.4) ? "Neat drawing with equal parts." : "",
      });
  });
  await part("next-step suggestions", async () => {
    await at("2026-08-22", "15:00");
    for (const [k, title] of [
      ["Class 5", "Equivalent fractions"],
      ["Class 10", "Equations and identities"],
    ] as const) {
      const t = w.teacherOf(k, "Mathematics"),
        cid = await conceptId(title, sub(k, "Mathematics"));
      await setInsightSettings(db, owner, {
        minEvidence: 2,
        retentionCheckDays: 14,
      });
      console.log(
        "    ",
        k,
        await proposeInsights(db, t, key_(k), cid),
        k === "Class 5"
          ? await proposeSupport(db, t, { groupKey: key_(k), conceptId: cid })
          : "",
      );
      const [first] = await q<{ id: string }>(
        "select id from learning_recommendations where concept_id=$1 order by created_at, id limit 1",
        [cid],
      );
      await decideRecommendation(db, t, {
        groupKey: key_(k),
        id: first!.id,
        decision: "accept",
      } as never);
    }
  });
  await part("reading references", async () => {
    await at("2026-07-15", "15:00");
    const t = w.teacherOf("Class 5", "Mathematics");
    for (const [kind, title, note] of [
      [
        "textbook",
        "Mathematics textbook, Class 5",
        "Chapter on fractions, pages 40 to 52",
      ],
      [
        "teacher_note",
        "Paper strip activity",
        "Cut ten strips before the lesson.",
      ],
    ] as const) {
      const { id } = await createReference(db, t, {
        kind,
        title,
        subjectId: sub("Class 5", "Mathematics"),
        board: kind === "textbook" ? "HBSE" : "",
        edition: kind === "textbook" ? "2025" : "",
        excerpt: "",
        note,
        url: "",
        ownWork: kind === "teacher_note",
      } as never);
      await publishReference(db, t, id);
      if (kind === "textbook")
        await authoriseReference(db, principal, id, {
          use: "publisher_licence",
        } as never).catch(() => {});
    }
  });
  await part("growth profiles", async () => {
    await at("2026-08-10", "16:00");
    for (const k of ["Class 5", "Class 10"]) {
      const t = w.classTeacherOf(k),
        all = (await listRubrics(db, t)) as unknown as {
          id: string;
          key: string;
          dimensions: { id: string }[];
        }[];
      const rubric = all.find((r) =>
        r.key.includes(k === "Class 5" ? "3_5" : "9_10"),
      )!;
      const maths = w.teacherOf(k, "Mathematics");
      for (const [i, p] of w.inClass(k).slice(0, 5).entries()) {
        const { id } = await startSnapshot(db, maths, {
          studentId: p.studentId,
          rubricId: rubric.id,
          periodStart: "2026-07-15",
          periodEnd: "2026-08-10",
        });
        const [obs] = await q<{ id: string }>(
          "select id from teacher_observations where enrollment_id=$1 limit 1",
          [p.enrollmentId],
        );
        if (!obs) throw new Error("no observation to use as evidence");
        await saveSnapshot(db, maths, {
          snapshotId: id,
          summary: "Became more confident in Mathematics this month.",
          entries: [
            {
              dimensionId: rubric.dimensions[0]!.id,
              note: "Explained the steps in clear words and used an example.",
              level: "developing",
              evidence: [{ kind: "observation", id: obs.id }],
            },
          ],
        });
        if (i < 4) await confirmSnapshot(db, maths, id);
      }
    }
  });
  await part("updates to parents", async () => {
    await at("2026-08-18", "12:00");
    for (const type of ["progress", "milestone"] as const)
      await saveTypeSetting(db, owner, {
        type,
        enabled: true,
        minDaysBetween: 14,
        language: "en",
      });
    for (const k of ["Class 5", "Class 10", "Nursery"])
      for (const [i, p] of w.inClass(k).slice(0, 5).entries()) {
        const t = w.classTeacherOf(k);
        const { id } = await createParentUpdate(db, t, {
          studentId: p.studentId,
          type: i % 2 ? "milestone" : "progress",
          body: "Your child took part well this week and finished the class work on time.",
          howToHelp: "Ask your child to show you one page of today's work.",
        });
        if (i < 4) await confirmParentUpdate(db, t, id);
        if (i < 3) await sendParentUpdate(db, t, id, new Date());
      }
  });
  await part("impact study", async () => {
    await at("2026-07-06", "12:00");
    const { id } = await createEvaluation(db, owner, {
      title: "Practice and small groups in Class 5",
      question:
        "Do children in Class 5 explain fractions better after a term of practice?",
      design: "before_after",
      groups: [key_("Class 5")],
      measures: [
        "check_understood_share",
        "lesson_records_per_week",
        "lesson_record_minutes",
        "teacher_concept_confidence",
      ],
      baselineFrom: "2026-05-04",
      baselineTo: "2026-05-29",
      followUpFrom: "2026-08-03",
      followUpTo: "2026-08-22",
    });
    await startEvaluation(db, owner, id);
    await computeMeasurements(db, owner, id, "baseline");
    await enterMeasurement(db, owner, id, {
      measure: "lesson_record_minutes",
      phase: "baseline",
      value: 12,
      sampleSize: 15,
      source: "Timed by the coordinator with 5 teachers in May",
    });
    await at("2026-08-22", "16:00");
    await computeMeasurements(db, owner, id, "follow_up");
    const form = (await openFeedbackForm(db, owner, id, {
      audience: "teacher",
      phase: "follow_up",
    })) as unknown as { id: string } | string;
    const formId = typeof form === "string" ? form : form.id;
    for (const k of ["Class 5"])
      await submitFeedback(
        db,
        w.teacherOf(k, "Mathematics"),
        formId,
        "teacher",
        { answers: [4, 4, 5], comment: "The practice sets save time." },
      );
    await createReport(db, owner, id, {
      improved: "More children explain fractions correctly in their own words.",
      notImproved: "Minutes to record a lesson were not measured again.",
      uncertain:
        "Small groups and practice ran together, so we cannot tell which one helped.",
      limits: "One class only, with no comparison group.",
      uptimePercent: "99.5",
    } as never);
  });
  await part("early warning scan", async () => {
    await at(DEMO_TODAY, "08:30");
    console.log("    ", await scanInstitute(db, w.tenantId));
  });
  void moveMyAttempt;
  void myPractice;
  await handle.pool.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
