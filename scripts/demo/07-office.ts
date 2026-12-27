import { createBatch } from "@/modules/academics-coaching/batches";
import {
  createCourse,
  linkSubjectToCourse,
} from "@/modules/academics-coaching/courses";
import { assignEnrollmentToBatch } from "@/modules/academics-coaching/assignments";
import { createSubject } from "@/modules/academics-school/subjects";
import {
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation/service";
import {
  assignStaffToBranchProgram,
  assignTeacher,
} from "@/modules/staff/assignments";
import {
  confirmNewStudent,
  linkExistingStudent,
} from "@/modules/admissions/application-duplicates";
import {
  activateApplication,
  approveApplication,
  rejectApplication,
  submitApplication,
} from "@/modules/admissions/application-workflow";
import {
  convertEnquiry,
  createApplication,
  selectBranchProgram,
} from "@/modules/admissions/applications";
import { submitPublicEnquiry } from "@/modules/admissions/public-submit";
import { setEnquiryStatus } from "@/modules/admissions/staff";
import {
  logEnquiryActivity,
  setEnquiryFollowup,
} from "@/modules/family-desk/followups";
import {
  raiseMyRequest,
  raiseRequestForFamily,
  replyToFamilyRequest,
  resolveFamilyRequest,
  updateFamilyRequest,
} from "@/modules/family-desk/requests";
import {
  saveAnnouncement,
  setAnnouncementStatus,
} from "@/modules/public-site/announcements";
import {
  setBranchPublic,
  setProgramPublic,
  updatePublicSite,
} from "@/modules/public-site/admin";
import {
  addSitting,
  bookForFamily,
  createPtmDay,
  recordMeetingOutcome,
  setPtmDayStatus,
} from "@/modules/meetings/days";
import { bookMyMeeting } from "@/modules/meetings/family";
import {
  completeTask,
  createTask,
  reviewTask,
  startTask,
} from "@/modules/tasks-approvals/tasks";
import { grantPermission } from "@/modules/tasks-approvals/grants";
import { addMyPickupPerson } from "@/modules/parent-portal/pickups";
import {
  addPickupPerson,
  markVisitorLeft,
  recordRefusedPickup,
  recordVisitor,
  releaseStudent,
  saveVisitorRetention,
} from "@/modules/operations/gate";
import {
  createItem,
  recordMovement,
  reportRepair,
  updateRepair,
} from "@/modules/operations/inventory";
import {
  issueCertificate,
  issueIdCard,
  revokeCertificate,
} from "@/modules/students/certificates";
import { confirmOnboardingStep } from "@/modules/growth/onboarding";
import {
  answerSupportRequest,
  raiseSupportRequest,
} from "@/modules/growth/support";
import { recordRecharge } from "@/modules/maintenance";
import {
  createWorkspace,
  discardPromo,
  requestPromo,
  saveBrandingProfile,
  saveBudget,
  savePromoSettings,
} from "@/modules/ai-carryon";
import {
  addPromoFee,
  addPromoOpening,
  addPromoTopper,
  promoPorts,
} from "@/modules/promo-sources";
import { updateLinkDetails } from "@/modules/students/links";
import {
  requestQuestion,
  setAssistantSettings,
} from "@/modules/assistant/settings";
import { setAssistantBudget } from "@/modules/assistant/usage";
import { jobHandlers } from "@/jobs/handlers";
import { runJobs } from "@/jobs/runner";
import { MockTextProvider } from "@/integrations/ai-providers/mock";
import { applyStatusUpdates } from "@/modules/notifications/deliveries";
import { DEMO_TODAY } from "./env";
import { addDays, at, db, eachLimit, handle, loadWorld, part, q } from "./lib";

async function main() {
  await at("2026-04-02", "10:00");
  const w = await loadWorld();
  const { owner, principal, accountant, frontdesk, coordinator } = w.ctx;
  const branchId = w.branchId;
  const parentOf = async (p: { guardianId: string }) => {
    const [g] = await q<{ email: string }>(
      "select u.email from guardians g join tenant_memberships tm on tm.id=g.membership_id join users u on u.id=tm.user_id where g.id=$1",
      [p.guardianId],
    );
    return w.as(g!.email.split("@")[0]!);
  };
  await part(
    "evening coaching: course, batch and 30 students with a second enrolment",
    async () => {
      const { id: program } = await createProgram(db, owner, {
        code: "coaching",
        name: "Evening Coaching",
        academicModel: "coaching",
      });
      const { id: pair } = (await offerProgramAtBranch(db, owner, {
        branchId,
        programId: program,
      })) as { id: string };
      const { id: maths } = await createSubject(db, owner, {
        branchProgramId: pair,
        name: "Mathematics",
      });
      const { id: science } = await createSubject(db, owner, {
        branchProgramId: pair,
        name: "Science",
      });
      const { id: course } = await createCourse(db, owner, {
        branchProgramId: pair,
        name: "Class 10 Board Preparation",
      });
      for (const s of [maths, science])
        await linkSubjectToCourse(db, owner, course, s);
      const { id: batch } = await createBatch(db, owner, {
        courseId: course,
        name: "Evening A",
        capacity: 40,
        slots: [1, 3, 5].map((weekday) => ({
          weekday,
          startsAt: "16:00",
          endsAt: "17:30",
        })),
      });
      for (const [name, subjectId] of [
        ["Vikram Sheoran", maths],
        ["Dr Praveen Kadian", science],
      ] as const) {
        const staffId = w.teachers.find((t) => t.name === name)!.staffId;
        await assignStaffToBranchProgram(db, owner, {
          staffId,
          branchProgramId: pair,
          startsOn: "2026-04-02",
        });
        await assignTeacher(db, owner, {
          staffId,
          kind: "subject_teacher",
          batchId: batch,
          subjectId,
          startsOn: "2026-04-02",
        });
      }
      await at("2026-04-08", "16:00");
      await eachLimit(w.inClass("Class 10").slice(0, 30), 5, async (p) => {
        const [s] = await q<{ dob: string; g: string; phone: string }>(
          "select st.date_of_birth::text dob, g.full_name g, g.phone from students st, guardians g where st.id=$1 and g.id=$2",
          [p.studentId, p.guardianId],
        );
        const { id } = await createApplication(db, frontdesk, {
          applicantName: p.name,
          dateOfBirth: s!.dob,
          guardianName: s!.g,
          guardianPhone: s!.phone,
        });
        await linkExistingStudent(db, frontdesk, id, p.studentId);
        await selectBranchProgram(db, frontdesk, id, pair);
        await submitApplication(db, frontdesk, id);
        await approveApplication(db, owner, id);
        const { enrollmentId } = await activateApplication(db, owner, id);
        await assignEnrollmentToBatch(db, owner, {
          enrollmentId,
          batchId: batch,
        });
      });
    },
  );
  await part("public website and announcements", async () => {
    await updatePublicSite(db, owner, {
      publicIntro:
        "A demo school from Nursery to Class 10, with evening coaching for Class 10.",
      publicAbout:
        "This site is filled with invented demo data. Classes run Monday to Saturday from 8:15 am.",
      contactApproved: true,
    });
    for (const r of await q<{ id: string }>(
      "select id from programs where tenant_id=$1",
      [w.tenantId],
    ))
      await setProgramPublic(db, owner, r.id, {
        listed: true,
        summary: "Admissions open for the 2026-27 session.",
      } as never);
    await setBranchPublic(db, owner, branchId, {
      listed: true,
      contactApproved: true,
    } as never);
    for (const [day, title, body] of [
      [
        "2026-04-02",
        "Admissions open",
        "Admissions for the 2026-27 session are open for Nursery to Class 9.",
      ],
      [
        "2026-08-03",
        "First term results",
        "First term results are ready on the parent site.",
      ],
      [
        "2026-08-17",
        "Independence Day celebrated",
        "Thank you to all parents who joined the flag hoisting.",
      ],
    ] as const) {
      await at(day, "12:00");
      const { id } = await saveAnnouncement(db, owner, { title, body });
      await setAnnouncementStatus(db, owner, {
        announcementId: id,
        action: "publish",
      });
    }
    await saveAnnouncement(db, owner, {
      title: "Winter uniform (draft)",
      body: "Winter uniform starts from 1 November.",
    });
  });
  await part(
    "enquiries from the website, follow-ups and applications",
    async () => {
      const kids: [string, string, string, string][] = [
        [
          "Aarohi Demo",
          "Meena Demo",
          "Nursery admission for my daughter",
          "2026-07-02",
        ],
        [
          "Kabir Demo",
          "Suresh Demo",
          "Class 6 admission, coming from another school",
          "2026-07-20",
        ],
        [
          "Tanvi Demo",
          "Rakesh Demo",
          "What are the fees for Class 3?",
          "2026-08-04",
        ],
        [
          "Yuvraj Demo",
          "Seema Demo",
          "Do you have a school bus from Barwala?",
          "2026-08-12",
        ],
        [
          "Ishaan Demo",
          "Naveen Demo",
          "Evening coaching for Class 10",
          "2026-08-19",
        ],
        ["Myra Demo", "Jyoti Demo", "LKG admission", "2026-08-21"],
        ["Vihaan Demo", "Anil Demo", "Class 1 admission", "2026-08-22"],
        ["Diya Demo", "Sonia Demo", "UKG admission next month", "2026-08-23"],
      ];
      for (const [
        i,
        [childName, guardianName, message, day],
      ] of kids.entries()) {
        await at(day, "11:00");
        const r = await submitPublicEnquiry(
          db,
          {
            tenantId: w.tenantId,
            instituteName: "Amit Coaching Institute Hansi",
            visitorAddress: null,
            secret: "demo-only",
          },
          {
            childName,
            guardianName,
            phone: `90000 2000${i}`,
            message,
            programCode: i === 4 ? "coaching" : "school",
            branchCode: "",
            consent: true,
          },
          "",
        );
        if (!r.ok) throw new Error(JSON.stringify(r));
      }
      const rows = await q<{ id: string; child_name: string }>(
        "select id, child_name from admission_enquiries where tenant_id=$1 order by created_at",
        [w.tenantId],
      );
      const id = (n: number) => rows[n]!.id;
      await at("2026-08-22", "12:00");
      for (const [n, due] of [
        [2, "2026-08-21"],
        [3, DEMO_TODAY],
        [4, DEMO_TODAY],
        [5, "2026-08-26"],
      ] as const)
        await setEnquiryFollowup(db, frontdesk, {
          enquiryId: id(n),
          assignedMembershipId: frontdesk.membershipId,
          dueOn: due,
        });
      await logEnquiryActivity(db, frontdesk, {
        enquiryId: id(3),
        kind: "call",
        outcome: "call_back",
        note: "Asked us to call after 6 pm",
        nextFollowUpOn: DEMO_TODAY,
      });
      await logEnquiryActivity(db, frontdesk, {
        enquiryId: id(1),
        kind: "visit",
        outcome: "visited",
        note: "Saw the classrooms, liked the lab",
      });
      await setEnquiryStatus(db, frontdesk, id(2), "contacted" as never);
      const { id: a1 } = await convertEnquiry(db, frontdesk, id(0));
      void a1; // stays a draft
      const { id: a2 } = await convertEnquiry(db, frontdesk, id(1));
      const more = async (applicantName: string, dob: string) =>
        (
          await createApplication(db, frontdesk, {
            applicantName,
            dateOfBirth: dob,
            guardianName: "Parent Demo",
            guardianPhone: "90000 30001",
          })
        ).id;
      for (const [app, end] of [
        [a2, "submit"],
        [await more("Reyansh Demo", "2018-02-11"), "submit"],
        [await more("Navya Demo", "2020-09-01"), "approve"],
        [await more("Arjun Demo", "2017-01-19"), "reject"],
      ] as const) {
        if (app === a2)
          await q(
            "update admission_applications set date_of_birth='2015-05-05' where id=$1 and date_of_birth is null",
            [app],
          );
        await confirmNewStudent(db, frontdesk, app);
        await selectBranchProgram(db, frontdesk, app, w.pairId);
        await submitApplication(db, frontdesk, app);
        if (end === "approve") await approveApplication(db, owner, app);
        if (end === "reject")
          await rejectApplication(
            db,
            owner,
            app,
            "The class is full this session." as never,
          );
      }
    },
  );
  await part(
    "complaints, questions and meeting requests from parents",
    async () => {
      const list = [
        [
          "Class 5",
          0,
          "complaint",
          "transport",
          "Bus came late",
          "The bus came late twice this week.",
        ],
        [
          "Class 10",
          1,
          "query",
          "fees",
          "Fee receipt",
          "Please tell me how to download the August receipt.",
        ],
        [
          "Nursery",
          0,
          "meeting",
          "academics",
          "Meet the class teacher",
          "I would like to talk about settling in.",
        ],
        [
          "Class 8",
          3,
          "complaint",
          "facilities",
          "Water cooler",
          "The water cooler on the first floor is not working.",
        ],
        [
          "Class 2",
          4,
          "query",
          "academics",
          "Homework book",
          "Which notebook is used for Hindi homework?",
        ],
        [
          "Class 9",
          2,
          "complaint",
          "staff",
          "Copy checking",
          "Science copies were not checked last month.",
        ],
      ] as const;
      const ids: string[] = [];
      for (const [i, [k, n, kind, category, subject, body]] of list.entries()) {
        await at(addDays("2026-08-14", i + (i > 1 ? 2 : 0)), "18:30");
        const p = w.inClass(k)[n]!;
        ids.push(
          (
            await raiseMyRequest(db, await parentOf(p), {
              kind,
              category,
              studentId: p.studentId,
              subject,
              body,
            })
          ).id,
        );
      }
      await at("2026-08-22", "13:00");
      await updateFamilyRequest(db, principal, {
        requestId: ids[0]!,
        assignedMembershipId: coordinator.membershipId,
        priority: "urgent",
        status: "in_progress",
      } as never);
      await replyToFamilyRequest(db, principal, {
        requestId: ids[0]!,
        body: "We have spoken to the driver. A new route starts on Monday.",
        internal: false,
      });
      await replyToFamilyRequest(db, principal, {
        requestId: ids[0]!,
        body: "Check with the bus owner again on Tuesday.",
        internal: true,
      });
      await replyToFamilyRequest(db, principal, {
        requestId: ids[1]!,
        body: "Open Fees, then Receipts, and press Download.",
        internal: false,
      });
      await resolveFamilyRequest(db, principal, {
        requestId: ids[1]!,
        resolution: "Explained how to download receipts.",
      });
      const p = w.inClass("Class 1")[7]!;
      await raiseRequestForFamily(db, principal, {
        guardianId: p.guardianId,
        studentId: p.studentId,
        kind: "meeting",
        category: "academics",
        priority: "low",
        subject: "Meet the class teacher",
        body: "Parent asked at the gate.",
      });
    },
  );
  await part("parent-teacher meeting days, with bookings", async () => {
    const day = async (heldOn: string, title: string, made: string) => {
      await at(made, "12:00");
      const { id: dayId } = await createPtmDay(db, principal, {
        branchId,
        title,
        heldOn,
        slotMinutes: 10,
        note: "Please bring the diary.",
      });
      const sit: { k: string; id: string }[] = [];
      for (const k of ["Nursery", "Class 5", "Class 9", "Class 10"]) {
        const staffId = w.assignments.find(
          (a) =>
            a.sectionId === w.klass(k).sectionId && a.kind === "class_teacher",
        )!.staffId;
        sit.push({
          k,
          id: (
            await addSitting(db, principal, {
              dayId,
              staffId,
              startsAt: "10:00",
              endsAt: "12:00",
              room: k,
              openToAll: false,
            } as never)
          ).id,
        });
      }
      await setPtmDayStatus(db, principal, { dayId, status: "open" });
      return { dayId, sit };
    };
    const past = await day(
      "2026-08-08",
      "First term result meeting",
      "2026-08-01",
    );
    const booked: { id: string; k: string }[] = [];
    for (const s of past.sit)
      for (const n of [0, 1, 2])
        booked.push({
          k: s.k,
          id: (
            await bookForFamily(db, principal, {
              sittingId: s.id,
              startsAt: `10:${n}0`,
              studentId: w.inClass(s.k)[n]!.studentId,
            })
          ).id,
        });
    await at("2026-08-08", "13:00");
    for (const [i, b] of booked.entries())
      await recordMeetingOutcome(db, w.classTeacherOf(b.k), {
        bookingId: b.id,
        outcome: i % 5 === 4 ? "no_show" : "attended",
        note:
          i % 5 === 4
            ? ""
            : "Talked about the results and daily practice at home.",
      });
    const next = await day(
      "2026-08-29",
      "August parent-teacher meeting",
      "2026-08-20",
    );
    await at("2026-08-21", "19:00");
    for (const s of next.sit)
      for (const n of [0, 3, 4]) {
        const p = w.inClass(s.k)[n]!;
        await bookMyMeeting(db, await parentOf(p), {
          sittingId: s.id,
          startsAt: `10:${n}0`,
          studentId: p.studentId,
        });
      }
  });
  await part("tasks and a temporary permission", async () => {
    await at("2026-08-18", "11:00");
    const teacher = w.classTeacherOf("Class 5");
    const task = (
      title: string,
      who: string,
      dueOn: string,
      priority: "low" | "normal" | "high" | "urgent",
      requiresReview = false,
    ) =>
      createTask(db, principal, {
        title,
        description: "",
        assigneeMembershipId: who,
        branchId,
        dueOn,
        priority,
        requiresReview,
        resourceType: "",
        resourceId: "",
      });
    const a = await task(
      "Prepare the half-yearly date sheet",
      coordinator.membershipId,
      "2026-08-28",
      "high",
    );
    const b = await task(
      "Check the Class 5 library books",
      teacher.membershipId,
      "2026-08-22",
      "normal",
      true,
    );
    const c = await task(
      "Match bank deposits for July",
      accountant.membershipId,
      "2026-08-20",
      "urgent",
      true,
    );
    await task(
      "Call families with two months due",
      accountant.membershipId,
      "2026-08-26",
      "high",
    );
    await task(
      "Collect drawing competition names",
      w.teacherOf("Class 5", "Drawing").membershipId,
      "2026-08-27",
      "low",
    );
    await startTask(db, coordinator, a.id);
    await startTask(db, teacher, b.id);
    await completeTask(db, teacher, b.id, "All 40 books are back.");
    await startTask(db, accountant, c.id);
    await completeTask(
      db,
      accountant,
      c.id,
      "Matched; one deposit was a day late.",
    );
    await reviewTask(db, principal, c.id, "accept");
    await at("2026-08-23", "11:00");
    await grantPermission(db, owner, {
      membershipId: coordinator.membershipId,
      permission: "fees.read",
      days: 7,
      reason: "Covers the fee desk this week",
      resourceType: "",
      resourceId: "",
      taskId: "",
    });
  });
  await part("gate: visitors, pick-up people and early release", async () => {
    await saveVisitorRetention(db, principal, 90);
    for (const [day, visitorName, purpose, meetingWith, left] of [
      ["2026-08-20", "Ramesh Demo", "delivery", "Office", true],
      ["2026-08-21", "Sushila Demo", "admission_enquiry", "Front desk", true],
      ["2026-08-22", "Harish Demo", "meeting", "Principal", true],
      [DEMO_TODAY, "Dinesh Demo", "repair_work", "Lab", false],
      [DEMO_TODAY, "Geeta Demo", "meeting", "Class 5 teacher", false],
    ] as const) {
      await at(day, "09:15");
      const { id } = await recordVisitor(db, coordinator, {
        branchId,
        visitorName,
        phone: "90000 40000",
        purpose,
        meetingWith,
        passNumber: `V-${day.slice(8)}`,
      });
      if (left) {
        await at(day, "10:05");
        await markVisitorLeft(db, coordinator, id);
      }
    }
    await at("2026-08-21", "12:30");
    const kid = w.inClass("Class 5")[0]!,
      small = w.inClass("Nursery")[0]!;
    const { id: uncle } = await addPickupPerson(
      db,
      coordinator,
      kid.studentId,
      { fullName: "Uncle Demo", relationship: "Uncle", phone: "90000 41000" },
    );
    await addMyPickupPerson(db, await parentOf(small), small.studentId, {
      fullName: "Grandmother Demo",
      relationship: "Grandmother",
      phone: "90000 42000",
    });
    await releaseStudent(db, coordinator, kid.studentId, { personId: uncle });
    await recordRefusedPickup(db, coordinator, small.studentId, {
      collectorName: "Unknown person",
      reason: "Not on the list; the parent was called and said no",
    });
  });
  await part("stock and repairs", async () => {
    await at("2026-07-03", "12:00");
    for (const [name, category, unit, reorderLevel, got, used] of [
      ["Chalk box", "Stationery", "boxes", 10, 40, 34],
      ["Answer sheets", "Exams", "packs", 20, 120, 60],
      ["Drawing sheets", "Stationery", "packs", 15, 50, 41],
      ["Football", "Sports", "pieces", 3, 8, 2],
      ["Lab beaker", "Science lab", "pieces", 10, 36, 4],
      ["Phenyl", "Cleaning", "litres", 5, 20, 12],
    ] as const) {
      const { id } = await createItem(db, coordinator, {
        branchId,
        name,
        category,
        unit,
        reorderLevel,
      });
      await recordMovement(db, coordinator, id, {
        kind: "received",
        quantity: got,
      });
      await recordMovement(db, coordinator, id, {
        kind: "issued",
        quantity: used,
        issuedTo: "Classrooms",
      });
    }
    await at("2026-08-19", "12:00");
    const t = w.classTeacherOf("Class 5");
    const r = [];
    for (const [location, description, urgency] of [
      ["Room Class 5", "Ceiling fan makes a loud noise", "urgent"],
      ["Computer room", "Two keyboards do not work", "normal"],
      ["First floor", "Water cooler is leaking", "normal"],
    ] as const)
      r.push(
        (
          await reportRepair(db, t, {
            branchId,
            location,
            description,
            urgency,
          })
        ).id,
      );
    await updateRepair(db, coordinator, r[0]!, {
      status: "in_progress",
      assignedTo: "Electrician",
    });
    await updateRepair(db, coordinator, r[1]!, {
      status: "done",
      assignedTo: "Computer shop",
      note: "Keyboards replaced",
      cost: "900",
    });
  });
  await part("certificates and ID cards", async () => {
    await at("2026-08-18", "13:00");
    const c10 = w.inClass("Class 10"),
      c5 = w.inClass("Class 5");
    for (const [p, kind, title, body] of [
      [
        c10[0]!,
        "bonafide",
        "Bonafide certificate",
        "is a student of Class 10 in the 2026-27 session.",
      ],
      [
        c5[0]!,
        "achievement",
        "Drawing competition",
        "won first place in the school drawing competition.",
      ],
      [
        c5[1]!,
        "participation",
        "Independence Day",
        "took part in the Independence Day programme.",
      ],
    ] as const)
      await issueCertificate(db, principal, {
        studentId: p.studentId,
        kind,
        title,
        body: `${p.name} ${body}`,
      });
    const bad = await issueCertificate(db, principal, {
      studentId: c5[2]!.studentId,
      kind: "participation",
      title: "Independence Day",
      body: `${c5[2]!.name} took part in the programme.`,
    });
    await revokeCertificate(db, principal, bad.id, "Issued twice");
    await eachLimit([...c10, ...c5], 6, async (p) => {
      await issueIdCard(db, principal, {
        studentId: p.studentId,
        validUntil: "2027-03-31",
      });
    });
  });
  await part("setup checklist, help requests and recharge", async () => {
    await at("2026-04-02", "13:00");
    await recordRecharge(db, {
      tenantId: w.tenantId,
      months: 6,
      kind: "paid",
      paidOn: "2026-04-02",
      reference: "DEMO-UTR-1",
    });
    await confirmOnboardingStep(db, owner, {
      step: "training",
      note: "Staff training done on 2 April 2026",
    });
    await at("2026-08-19", "15:00");
    const { id } = await raiseSupportRequest(db, w.classTeacherOf("Class 5"), {
      topic: "question",
      subject: "Printing a worksheet",
      body: "How do I print a practice sheet for the whole class?",
      screen: "/admin/activities",
    });
    await raiseSupportRequest(db, principal, {
      topic: "website",
      subject: "Change the colour",
      body: "Please use a darker blue on the public website.",
      screen: "",
    });
    await answerSupportRequest(db, {
      id,
      response: "Open the activity and press Print worksheet.",
    });
  });
  await part(
    "Promo Shorts (test AI provider, nothing is sent out; videos wait for the worker)",
    async () => {
      await at("2026-08-10", "15:00");
      await createWorkspace(db, owner, { name: "Demo channel" });
      await saveBudget(db, owner, { monthlyLimitUsd: "5" });
      await saveBrandingProfile(db, owner, {
        displayName: "Amit Coaching Institute Hansi",
        defaultLanguage: "en",
        defaultHashtags: ["class10"],
        socialLinks: [],
      } as never);
      await savePromoSettings(db, owner, promoPorts, {
        frequency: "weekly",
        weekday: 1,
        time: "09:00",
        language: "en",
      });
      const [school] = await q<{ id: string }>(
        "select id from programs where tenant_id=$1 and code='school'",
        [w.tenantId],
      );
      await addPromoOpening(db, owner, {
        place: `${school!.id}:${branchId}`,
        batchId: "",
        opensOn: "2026-08-01",
        closesOn: "2026-09-30",
        startsOn: "2026-10-05",
      });
      await addPromoFee(db, owner, {
        text: "Brothers and sisters get a discount",
        isPublic: true,
      });
      await addPromoFee(db, owner, {
        text: "New fee plan, still being decided",
        isPublic: false,
      });
      // One family agreed to their child's name and result being shown.
      const child = w.inClass("Class 10")[0]!;
      const [link] = await q<{
        id: string;
        relationship_type: string;
        is_primary_contact: boolean;
        may_receive_messages: boolean;
        permitted_access: string[];
      }>(
        "select id, relationship_type, is_primary_contact, may_receive_messages, permitted_access from student_guardians where student_id=$1 and guardian_id=$2",
        [child.studentId, child.guardianId],
      );
      await updateLinkDetails(db, owner, link!.id, {
        relationshipType: link!.relationship_type,
        isPrimaryContact: link!.is_primary_contact,
        mayReceiveMessages: link!.may_receive_messages,
        mayAppearInPromos: true,
        permittedAccess: link!.permitted_access,
      } as never);
      await addPromoTopper(db, owner, {
        studentId: child.studentId,
        achievement: "First in the Class 10 unit test",
      });
      const ai = new MockTextProvider();
      const made: string[] = [];
      for (const [title, line] of [
        ["Admissions are open", "Nursery to Class 10"],
        ["Visit our campus", "Come and meet the teachers"],
        ["Brothers and sisters", "They get a discount"],
      ] as const) {
        ai.answerNext(
          JSON.stringify({
            title,
            description: `${title}. ${line}.`,
            hashtags: ["#Admissions"],
            scenes: [
              { heading: title, caption: line, photo: null },
              {
                heading: "Our school",
                caption: "Learning step by step",
                photo: null,
              },
              {
                heading: "Come and see",
                caption: "Talk to us at the office",
                photo: null,
              },
            ],
          }),
        );
        const short = await requestPromo(db, owner, promoPorts, ai);
        if (short.state !== "draft")
          throw new Error(
            `Promo Short "${title}": ${short.state} ${short.errorCode}`,
          );
        made.push(short.id);
      }
      await discardPromo(db, owner, made[2]!);
    },
  );
  await part("office assistant settings", async () => {
    await setAssistantBudget(db, owner, "5");
    await setAssistantSettings(db, owner, {
      openDirectly: true,
      aiSummary: false,
      keepRecent: true,
      collectRequests: true,
    });
    await requestQuestion(
      db,
      owner,
      "Which class has the best attendance this month?",
    );
  });
  await part(
    "waiting WhatsApp messages delivered by the test sender",
    async () => {
      await at(DEMO_TODAY, "09:30");
      let n = 0;
      // The app has no screen for these names; without them every WhatsApp message fails as template_missing.
      for (const event of [
        "receipt",
        "reminder",
        "absence",
        "absence_corrected",
        "result",
        "result_corrected",
        "class_cover",
        "learning_note",
        "parent_update",
      ])
        await q(
          "insert into message_templates (tenant_id, event, channel, provider_template) values ($1, $2, 'whatsapp', $3) on conflict do nothing",
          [w.tenantId, event, `demo_${event}`],
        );
      const handlers = jobHandlers();
      const until = performance.now() + 45_000;
      while (performance.now() < until) {
        const r = await Promise.all(
          Array.from({ length: 6 }, () =>
            runJobs(db, handlers, { limit: 100 }),
          ),
        );
        const got = r.reduce((s, x) => s + x.claimed, 0);
        n += got;
        if (!got) break;
      }
      const sent = await q<{ id: string }>(
        "select provider_message_id id from notification_deliveries where tenant_id=$1 and status='queued' and provider_message_id is not null",
        [w.tenantId],
      );
      for (let i = 0; i < sent.length; i += 200)
        await applyStatusUpdates(
          db,
          w.tenantId,
          sent.slice(i, i + 200).map((m, j) => ({
            providerMessageId: m.id,
            status: j % 3 ? ("read" as const) : ("delivered" as const),
            at: new Date(),
          })),
        );
      console.log(`     ${n} jobs handled, ${sent.length} messages delivered`);
    },
  );
  await handle.pool.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
