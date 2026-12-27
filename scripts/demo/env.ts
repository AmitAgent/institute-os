/**
 * The demo's settings. Set here, before the app's code reads them, so nothing from .env.local reaches an outside
 * service: no WhatsApp, no email, no paid AI, no YouTube, no payment gateway.
 */
export const DEMO_DB = "institute_os_demo";
export const DEMO_PORT = 3100;
export const DEMO_FILES_PORT = 3199;
export const DEMO_PASSWORD = "Demo@12345";
export const DEMO_SLUG = "amit-coaching-hansi";
/** The day the demo opens on. */
export const DEMO_TODAY = "2026-08-24";
export const ADMIN_URL =
  "postgresql://institute:institute_local@127.0.0.1:5432/institute_os";
export const DEMO_URL = `postgresql://institute:institute_local@127.0.0.1:5432/${DEMO_DB}`;

export const DEMO_ENV: Record<string, string> = {
  APP_ENV: "local",
  DATABASE_URL: DEMO_URL,
  DATABASE_MODE: "single",
  DEFAULT_TENANT_SLUG: DEMO_SLUG,
  AUTH_SECRET: "demo-only-secret-demo-only-secret-0001",
  AUTH_BASE_URL: `http://localhost:${DEMO_PORT}`,
  AUTH_EMAIL_DRIVER: "off",
  STORAGE_DRIVER: "s3",
  S3_ENDPOINT: `http://127.0.0.1:${DEMO_FILES_PORT}`,
  S3_REGION: "auto",
  S3_BUCKET: "demo-files",
  S3_ACCESS_KEY_ID: "demo",
  S3_SECRET_ACCESS_KEY: "demo",
  WHATSAPP_DRIVER: "mock",
  EMAIL_DRIVER: "mock",
  AI_TEXT_DRIVER: "mock",
  YOUTUBE_DRIVER: "mock",
  CARRYON_TOKEN_KEY: Buffer.alloc(32, 7).toString("base64"),
  INSTITUTE_SECRETS_KEY: Buffer.alloc(32, 9).toString("base64"),
  PAYMENT_GATEWAY_DRIVER: "mock",
  MAINTENANCE_PAYMENT_DRIVER: "off",
  CRON_SECRET: "demo-only-cron-secret-demo-only-0001",
};
export function applyDemoEnv() {
  Object.assign(process.env, DEMO_ENV);
}
