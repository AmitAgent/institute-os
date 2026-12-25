import { z } from "zod";
import type { ScreenArgs } from "./env";

/**
 * What the first call may say (Phase 91, ADR-0100): ONE strict JSON object. Up to three screens to read with short text
 * arguments, or that the question is general, or off topic. Anything else looks up nothing. There is no place in it for
 * an id, an institute or a person to act as.
 */
export const MAX_SCREENS = 3;

const words = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{M}\p{N} .,'’&\-–/()·:]+$/u);

const args = z.strictObject({
  record: words.optional(),
  group: words.optional(),
  search: words.optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
});

const choice = z.union([
  z.strictObject({
    calls: z
      .array(
        z.strictObject({
          screen: z.string().regex(/^[a-z0-9-]{1,60}$/),
          args: args.default({}),
        }),
      )
      .min(1)
      .max(MAX_SCREENS),
  }),
  z.strictObject({ general: z.literal(true) }),
  z.strictObject({ offTopic: z.literal(true) }),
]);

export type RoleCallChoice = { screen: string; args: ScreenArgs };
export type RoleChoice =
  { calls: RoleCallChoice[] } | { general: true } | { offTopic: true };

export function parseRoleChoice(text: string): RoleChoice | null {
  const bare = text
    .trim()
    .replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, "$1")
    .trim();
  if (bare.length > 2000) return null;
  try {
    const parsed = choice.safeParse(JSON.parse(bare));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
