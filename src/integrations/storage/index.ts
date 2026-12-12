import "server-only";
import { getEnv } from "@/lib/env";
import { MockStorage } from "./mock";
import { S3Storage } from "./s3";
import type { StorageAdapter } from "./types";

export * from "./keys";
export * from "./types";
export * from "./validate";
export { MockStorage } from "./mock";
export { S3Storage } from "./s3";

const holder = globalThis as unknown as { __instituteStorage?: StorageAdapter };

/**
 * The configured storage. `STORAGE_DRIVER=s3` with the S3_* settings uses the real bucket; anything else uses the
 * in-memory mock, which production refuses (getEnv checks). Kept on globalThis so the mock survives dev reloads.
 */
export function getStorage(): StorageAdapter {
  if (holder.__instituteStorage) return holder.__instituteStorage;
  const env = getEnv();
  holder.__instituteStorage =
    env.STORAGE_DRIVER === "s3"
      ? new S3Storage({
          endpoint: env.S3_ENDPOINT!,
          bucket: env.S3_BUCKET!,
          region: env.S3_REGION,
          accessKeyId: env.S3_ACCESS_KEY_ID!,
          secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
        })
      : new MockStorage(env.AUTH_SECRET ?? "development-only-storage-secret");
  return holder.__instituteStorage;
}

/** For tests: use this adapter instead of the configured one. */
export function setStorageForTests(adapter: StorageAdapter | undefined) {
  holder.__instituteStorage = adapter;
}
