import "server-only";
import { headers } from "next/headers";
import { getEnv } from "@/lib/env";

/**
 * This institute's own address for a server action, from the Host header the tenancy layer resolved (ADR-0003).
 * Upload sessions are opened for this origin so the browser can send bytes from it.
 */
export async function actionOrigin(): Promise<string> {
  const host = (await headers()).get("host");
  if (!host || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host))
    throw new Error("no usable host");
  const local = ["local", "test"].includes(getEnv().APP_ENV);
  return `${local ? "http" : "https"}://${host.toLowerCase()}`;
}
