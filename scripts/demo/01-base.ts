import { resolve } from "node:path";
import { provisionInstitute } from "../lib/provision-institute";
import { createAuth } from "@/modules/identity-access/auth";
import { createUnconfiguredMailer } from "@/modules/identity-access/mailer";
import {
  createUserWithPasswordHash,
  createPortalAccounts,
} from "@/modules/identity-access/users";
import {
  assignRoleUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import { loadPresets, readPresetFiles } from "@/modules/tenancy/presets";
import {
  FEATURE_FLAG_KEYS,
  FEATURE_REQUIRES,
  setFeatureFlag,
} from "@/modules/operations/feature-flags";
import {
  assignStaffToBranchProgram,
  assignTeacher,
  createStaff,
  linkStaffAccount,
} from "@/modules/staff";
import { placeEnrollmentInSection } from "@/modules/academics-school";
import { confirmNewStudent } from "@/modules/admissions/application-duplicates";
import {
  activateApplication,
  approveApplication,
  submitApplication,
} from "@/modules/admissions/application-workflow";
import {
  createApplication,
  selectBranchProgram,
} from "@/modules/admissions/applications";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { createGuardianPortalAccess } from "@/modules/students/portal-access";
import { createStudentPortalAccess } from "@/modules/students/student-portal-access";
import { saveGuardianNotificationPreferences } from "@/modules/communications/preferences";
import { DEMO_PASSWORD, DEMO_SLUG } from "./env";
import { at, contextOf, db, eachLimit, handle, q, rnd } from "./lib";
import { makePeople } from "./people";
import { CLASSES, SUBJECTS, TEACHERS, slug, weeklyPeriods } from "./plan";

const script = { userId: null, source: "script" as const };
const step = (t: string) =>
  console.log(`${(performance.now() / 1000).toFixed(0)}s ${t}`);

async function main() {
  await at("2026-03-16", "09:00");
  const auth = createAuth({
    db,
    secret: process.env.AUTH_SECRET!,
    baseURL: process.env.AUTH_BASE_URL!,
    appEnv: "local",
    mailer: createUnconfiguredMailer(),
    loadTenantOrigins: async () => [],
  });
  const passwordHash = await (await auth.$context).password.hash(DEMO_PASSWORD);
  const user = (email: string, name: string) =>
    createUserWithPasswordHash(auth, {
      name,
      email: `${email}@demo.test`,
      passwordHash,
    });

  const files = readPresetFiles(resolve("config/institute-presets"));
  await loadPresets(
    db,
    files.map((f) =>
      f.key !== "haryana-board-nursery-10"
        ? f
        : {
            ...f,
            defaultLanguage: "en" as const,
            programs: [
              {
                ...f.programs[0]!,
                classes: CLASSES,
                sections: ["A"],
                subjects: SUBJECTS,
                classSubjects: Object.fromEntries(
                  CLASSES.map((k) => [k, Object.keys(weeklyPeriods(k))]),
                ),
              },
            ],
          },
    ),
  );
  const ownerUser = await user("owner", "Amit Kumar (Owner)");
  const { tenantId } = await provisionInstitute(db, {
    slug: DEMO_SLUG,
    name: "Amit Coaching Institute Hansi",
    presetKey: "haryana-board-nursery-10",
    domain: null,
    branchName: "Hansi Main Campus",
    startYear: 2026,
    ownerUserId: ownerUser.id,
  });
  await q(
    `update tenant_settings set contact_phone='90000 00001', contact_email='office@demo.test', address_line='Demo Road, Near Bus Stand', city='Hansi', state='Haryana', postal_code='125033', public_contact_approved=true,
    public_intro='A demo school from Nursery to Class 10, with evening coaching.', public_about='This is a demonstration institute. Every student, parent, teacher and payment here is invented.' where tenant_id=$1`,
    [tenantId],
  );
  await q(
    `update tenant_branding set brand_name='Amit Coaching Institute', short_name='Amit Coaching', tagline='School · Coaching · Competitive Prep', logo_path='/tenants/amit-coaching-hansi/logo.png', primary_color='#0f2347', accent_color='#e8a917' where tenant_id=$1`,
    [tenantId],
  );
  const owner = await contextOf(tenantId, "owner@demo.test");

  // Every switch on, except compulsory two-factor (it would lock the owner out of the demo until set up).
  const on = new Set<string>();
  let left = FEATURE_FLAG_KEYS.filter(
    (k) => k !== "identity.two_factor_required",
  );
  while (left.length) {
    for (const k of left) {
      const base = FEATURE_REQUIRES[k];
      if (base && !on.has(base)) continue;
      await setFeatureFlag(db, owner, { key: k, enabled: true });
      on.add(k);
    }
    left = left.filter((k) => !on.has(k));
  }
  step(`institute ready, ${on.size} features on`);

  const [pair] = await q<{ id: string; branch_id: string }>(
    "select id, branch_id from branch_programs where tenant_id=$1",
    [tenantId],
  );
  const sections = await q<{ id: string; name: string }>(
    "select s.id, c.name from school_sections s join school_classes c on c.id=s.class_id where s.tenant_id=$1",
    [tenantId],
  );
  const sectionOf = (k: string) => sections.find((s) => s.name === k)!.id;
  const subjects = await q<{ id: string; name: string }>(
    "select id, name from subjects where tenant_id=$1",
    [tenantId],
  );
  const subjectOf = (s: string) => subjects.find((x) => x.name === s)!.id;

  const member = async (email: string, name: string, role: string) => {
    const u = await user(email, name);
    await grantMembershipUnchecked(db, { tenantId, userId: u.id }, script);
    await assignRoleUnchecked(
      db,
      { tenantId, userId: u.id, roleKey: role },
      script,
    );
    return contextOf(tenantId, `${email}@demo.test`);
  };
  const staff = async (
    email: string,
    name: string,
    role: string,
    expertise: string,
    joinedOn: string,
  ) => {
    const ctx = await member(email, name, role);
    const { id } = await createStaff(db, owner, {
      fullName: name,
      homeBranchId: pair!.branch_id,
      employmentStatus: "active",
      subjectExpertise: expertise,
      joinedOn,
    });
    await linkStaffAccount(db, owner, id, ctx.membershipId);
    await assignStaffToBranchProgram(db, owner, {
      staffId: id,
      branchProgramId: pair!.id,
      startsOn: "2026-03-16",
    });
    return id;
  };
  await staff(
    "principal",
    "Dr Meenakshi Rao",
    "principal",
    "Principal",
    "2018-04-01",
  );
  await staff(
    "accounts",
    "Rajiv Bansal",
    "accountant",
    "Accounts",
    "2019-07-01",
  );
  await staff(
    "frontdesk",
    "Preeti Soni",
    "admission_assistant",
    "Front desk and admissions",
    "2022-04-01",
  );
  await staff(
    "coordinator",
    "Harish Chander",
    "branch_coordinator",
    "Academic coordinator",
    "2020-04-01",
  );
  for (const [i, t] of TEACHERS.entries()) {
    const id = await staff(
      `teacher${i + 1}`,
      t.name,
      "teacher",
      t.expertise,
      `20${15 + (i % 10)}-04-01`,
    );
    if (t.classTeacher)
      await assignTeacher(db, owner, {
        staffId: id,
        kind: "class_teacher",
        sectionId: sectionOf(t.classTeacher),
        startsOn: "2026-04-01",
      });
    for (const [s, ks] of t.teaches)
      for (const k of ks)
        await assignTeacher(db, owner, {
          staffId: id,
          kind: "subject_teacher",
          sectionId: sectionOf(k),
          subjectId: subjectOf(s),
          startsOn: "2026-04-01",
        });
  }
  step("15 teachers and 4 office staff");

  await at("2026-04-01", "08:00");
  const desk = await contextOf(tenantId, "frontdesk@demo.test");
  const { families, children } = makePeople(CLASSES.length, 100);
  const accounts = {
    ...createPortalAccounts(auth),
    sendSetupLink: async () => {},
  };
  const ids = new Map<number, string>();
  await eachLimit(
    children.map((c, i) => ({ c, i })),
    10,
    async ({ c, i }) => {
      const f = families[c.family]!;
      const { id } = await createApplication(db, desk, {
        applicantName: c.name,
        dateOfBirth: c.dob,
        guardianName: f.guardian,
        guardianPhone: f.phone,
      });
      await confirmNewStudent(db, desk, id);
      await selectBranchProgram(db, desk, id, pair!.id);
      await submitApplication(db, desk, id);
      await approveApplication(db, owner, id);
      const { studentId, enrollmentId } = await activateApplication(
        db,
        owner,
        id,
      );
      await placeEnrollmentInSection(db, owner, {
        enrollmentId,
        sectionId: sectionOf(CLASSES[c.klass]!),
      });
      ids.set(i, studentId);
    },
  );
  step("1300 students admitted and placed");

  const roll = new Map<number, string>();
  for (let k = 0; k < CLASSES.length; k++)
    children
      .map((c, i) => ({ c, i }))
      .filter((x) => x.c.klass === k)
      .sort((a, b) => (a.c.name < b.c.name ? -1 : 1))
      .forEach((x, n) =>
        roll.set(x.i, `${slug(CLASSES[k]!)}.${String(n + 1).padStart(3, "0")}`),
      );
  await eachLimit(
    families.map((f, n) => ({ f, n })),
    10,
    async ({ f, n }) => {
      const kids = children
        .map((c, i) => ({ c, i }))
        .filter((x) => x.c.family === n);
      let guardianId = "";
      for (const { i } of kids) {
        const details = {
          relationshipType: f.relation,
          isPrimaryContact: true,
          mayReceiveMessages: true,
          permittedAccess: [
            "attendance",
            "fees",
            "results",
            "homework",
            "notices",
          ] as ("attendance" | "fees" | "results" | "homework" | "notices")[],
        };
        let linkId: string;
        if (!guardianId) {
          const g = await createGuardian(
            db,
            owner,
            { fullName: f.guardian, phone: f.phone },
            { studentId: ids.get(i)!, details },
          );
          guardianId = g.id;
          linkId = g.linkId!;
        } else
          linkId = (
            await linkGuardian(db, owner, {
              studentId: ids.get(i)!,
              guardianId,
              details,
            })
          ).id;
        await verifyLink(db, owner, linkId, "document_checked");
      }
      const email = `parent.${roll.get(kids[0]!.i)}@demo.test`;
      await createGuardianPortalAccess(db, owner, accounts, guardianId, {
        email,
      });
      const [u] = await q<{ id: string }>(
        "select id from users where email=$1",
        [email],
      );
      await saveGuardianNotificationPreferences(
        db,
        { tenantId, guardianId, actorUserId: u!.id },
        {
          whatsappOptIn: n % 5 !== 0,
          smsOptIn: false,
          emailOptIn: n % 3 === 0,
          noticesEnabled: true,
          attendanceEnabled: true,
          feesEnabled: true,
          quietHoursStart: "21:00",
          quietHoursEnd: "07:00",
        },
      );
    },
  );
  step(`${families.length} parents linked, verified and given logins`);
  await eachLimit([...ids], 10, async ([i, studentId]) => {
    await createStudentPortalAccess(db, owner, accounts, studentId, {
      email: `student.${roll.get(i)}@demo.test`,
    });
  });
  // Portal accounts start without a password (the person chooses one by email). The demo gives all of them the same.
  await q(
    `insert into accounts (user_id, provider_id, account_id, password) select u.id, 'credential', u.id::text, $1 from users u where not exists (select 1 from accounts a where a.user_id=u.id)`,
    [passwordHash],
  );
  await q("update users set email_verified=true");
  void rnd;
  step("students given logins");
  await handle.pool.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
