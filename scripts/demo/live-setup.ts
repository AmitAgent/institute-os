import { hashPassword } from "better-auth/crypto";
import { Client } from "pg";
import { DEMO_SLUG, DEMO_URL } from "./env";
/** Points the demo at its public address and gives every demo login the live password. Demo database only. */
async function main() {
  const { LIVE_HOST, LIVE_PASSWORD } = process.env;
  if (!LIVE_HOST || !LIVE_PASSWORD)
    throw new Error("LIVE_HOST and LIVE_PASSWORD are needed");
  const db = new Client({ connectionString: DEMO_URL });
  await db.connect();
  await db.query("update tenants set primary_domain=$1 where slug=$2", [
    LIVE_HOST,
    DEMO_SLUG,
  ]);
  await db.query(
    "update accounts set password=$1 where provider_id='credential'",
    [await hashPassword(LIVE_PASSWORD)],
  );
  await db.query("delete from sessions");
  await db.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
