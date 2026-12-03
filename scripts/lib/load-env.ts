import { config } from "dotenv";

/** Load .env.local then .env, like Next.js. Existing process env values win. */
export function loadLocalEnv(): void {
  config({ path: ".env.local", quiet: true });
  config({ quiet: true });
}
