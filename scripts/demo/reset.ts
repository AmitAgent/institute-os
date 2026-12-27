import { recreateDemoDatabase } from "./db";
recreateDemoDatabase().catch((e) => {
  console.error(e);
  process.exit(1);
});
