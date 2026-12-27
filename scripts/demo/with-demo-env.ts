import { spawnSync } from "node:child_process";
import { applyDemoEnv } from "./env";

/** Runs a tool from node_modules/.bin with the demo's settings:  npx tsx scripts/demo/with-demo-env.ts next build */
applyDemoEnv();
const [tool, ...args] = process.argv.slice(2);
if (!tool) throw new Error("Name the tool to run.");
const done = spawnSync(`node_modules/.bin/${tool}`, args, { stdio: "inherit" });
if (done.error) console.error(done.error.message);
process.exit(done.status ?? 1);
