import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { schema } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import {
  describeServiceAccounts,
  resealServiceAccounts,
  saveServiceAccount,
  SERVICE_FIELDS,
  SERVICE_KINDS,
  serviceKeys,
  setServiceAccountEnabled,
  type ServiceKind,
} from "../src/modules/service-accounts";
import { forEachInstituteDb, openInstituteDb } from "./lib/institute-db";
import { loadLocalEnv } from "./lib/load-env";

/**
 * An institute's own WhatsApp, AI and payment accounts (Phase 79, ADR-0091), for the provider. The values are asked for
 * one by one and not shown (or read from standard input, one per line, in the order asked): never on the command line,
 * where other users and the shell's history would see them.
 *
 *   npm run service-accounts -- --tenant <slug>                              # what is set (no secrets)
 *   npm run service-accounts -- --tenant <slug> --set whatsapp|ai|payments
 *   npm run service-accounts -- --tenant <slug> --off <service>  |  --on <service>
 *   npm run service-accounts -- --reseal                                     # after changing INSTITUTE_SECRETS_KEY
 */
const kind = (value: string): ServiceKind => {
  if (!(SERVICE_KINDS as readonly string[]).includes(value))
    throw new Error(`The service is one of: ${SERVICE_KINDS.join(", ")}.`);
  return value as ServiceKind;
};

async function askAll(fields: readonly string[]) {
  const terminal = Boolean(process.stdin.isTTY);
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal,
  });
  // Do not echo what is typed or pasted.
  if (terminal)
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput =
      () => {};
  const lines = rl[Symbol.asyncIterator]();
  const values: Record<string, string> = {};
  try {
    for (const field of fields) {
      if (terminal) process.stdout.write(`${field}: `);
      const line = await lines.next();
      if (terminal) process.stdout.write("\n");
      values[field] = line.done ? "" : String(line.value).trim();
    }
  } finally {
    rl.close();
  }
  return values;
}

async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: {
      tenant: { type: "string" },
      set: { type: "string" },
      on: { type: "string" },
      off: { type: "string" },
      reseal: { type: "boolean" },
    },
  });
  const env = parseEnv();
  if (values.reseal) {
    const keys = serviceKeys(env);
    if (!keys) throw new Error("INSTITUTE_SECRETS_KEY is not set.");
    await forEachInstituteDb(env, async ({ db }, label) => {
      const n = await resealServiceAccounts(db, keys);
      console.log(
        `${label ?? "all institutes"}: ${n} account(s) sealed again.`,
      );
    });
    return;
  }
  if (!values.tenant) throw new Error("Give --tenant <slug> or --reseal.");
  if ([values.set, values.on, values.off].filter(Boolean).length > 1)
    throw new Error("Give only one of --set, --on and --off.");
  const { db, pool } = await openInstituteDb(env, values.tenant);
  try {
    const [tenant] = await db
      .select({ id: schema.tenants.id })
      .from(schema.tenants)
      .where(eq(schema.tenants.slug, values.tenant));
    if (!tenant) throw new Error(`No institute "${values.tenant}".`);
    if (values.set) {
      const service = kind(values.set);
      const { hint } = await saveServiceAccount(
        db,
        serviceKeys(env),
        tenant.id,
        service,
        await askAll(SERVICE_FIELDS[service]),
      );
      console.log(`Saved: ${service}, ${hint}.`);
    } else if (values.on || values.off) {
      const service = kind((values.on ?? values.off)!);
      await setServiceAccountEnabled(
        db,
        tenant.id,
        service,
        Boolean(values.on),
      );
      console.log(`${service} is now ${values.on ? "on" : "off"}.`);
    }
    for (const a of await describeServiceAccounts(db, tenant.id))
      console.log(
        `${a.service.padEnd(9)} ${a.configured ? (a.enabled ? "on " : "off") : "not set"}  ${a.hint ?? ""}`,
      );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Failed.");
  process.exitCode = 1;
});
