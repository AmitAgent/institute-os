import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { createDb } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { createAuth } from "../src/modules/identity-access/auth";
import { createUnconfiguredMailer } from "../src/modules/identity-access/mailer";
import {
  UserAlreadyExistsError,
  createUserWithPassword,
} from "../src/modules/identity-access/users";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Secure setup script for the first owner account (Phase 05).
 *
 *   npm run create-owner -- --email owner@example.in --name "Owner Name"
 *
 * The password is NEVER a command-line argument and is never stored in code or files:
 *   - set OWNER_PASSWORD in the environment for this one run, or
 *   - leave it unset and type it at the hidden prompt (asked twice).
 * Safe to run in production (that is its purpose). It only creates a user that does not exist yet and
 * never changes an existing account. Tenant membership and the owner role are attached in Phase 06.
 */

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(
        new Error(
          "No terminal available for the password prompt. Set OWNER_PASSWORD for this run instead.",
        ),
      );
      return;
    }
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const write = (rl as unknown as { _writeToOutput: (s: string) => void })
      ._writeToOutput;
    process.stdout.write(question);
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput =
      () => undefined; // do not echo the typed characters
    rl.question("", (answer) => {
      (
        rl as unknown as { _writeToOutput: (s: string) => void }
      )._writeToOutput = write;
      process.stdout.write("\n");
      rl.close();
      resolve(answer);
    });
  });
}

async function readPassword(): Promise<string> {
  const fromEnv = process.env.OWNER_PASSWORD;
  if (fromEnv) return fromEnv;
  const first = await promptHidden("Password (min 10 characters): ");
  const second = await promptHidden("Repeat password: ");
  if (first !== second) throw new Error("The two passwords do not match.");
  return first;
}

async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: {
      email: { type: "string" },
      name: { type: "string" },
    },
  });
  if (!values.email || !values.name) {
    throw new Error(
      'Usage: npm run create-owner -- --email <email> --name "<full name>"',
    );
  }
  const env = parseEnv();
  if (!env.AUTH_SECRET) {
    throw new Error("AUTH_SECRET is not set (see .env.example).");
  }
  const password = await readPassword();

  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    const auth = createAuth({
      db,
      secret: env.AUTH_SECRET,
      baseURL: env.AUTH_BASE_URL ?? "http://localhost:3000",
      appEnv: env.APP_ENV,
      mailer: createUnconfiguredMailer(),
      loadTenantOrigins: async () => [],
    });
    const user = await createUserWithPassword(auth, {
      name: values.name,
      email: values.email,
      password,
    });
    console.log(`Created owner account ${user.email}. You can sign in now.`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  if (error instanceof UserAlreadyExistsError) {
    console.error(`${error.message} Nothing was changed.`);
  } else if (error instanceof Error && error.name === "ZodError") {
    console.error(
      "Invalid input: check the email address, name and that the password has at least 10 characters.",
    );
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exit(1);
});
