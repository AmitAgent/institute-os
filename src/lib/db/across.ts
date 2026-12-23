import { getEnv } from "../env";
import { getControlDb, withAllTenants } from "./index";
import { listInstituteDatabases, withInstituteDatabase } from "./institutes";

/**
 * Route handlers that are not tied to one institute's host (ADR-0085, ADR-0086): cron, workers and webhooks.
 *
 * Single database: the handler runs once, across all institutes (row-level security `all`).
 * One database per institute: it runs once per active institute database, each with a fresh copy of the request.
 * With `until`, the first response it accepts is returned (a webhook or job belongs to one institute); otherwise the
 * first refusal (401, 404 …) is returned at once, or the institutes' answers together.
 */
const noStore = { "Cache-Control": "no-store" };

export function acrossAllInstitutes<R extends unknown[]>(
  handler: (request: Request, ...rest: R) => Promise<Response>,
  options: { until?: (response: Response) => Promise<boolean> } = {},
) {
  return async (request: Request, ...rest: R): Promise<Response> => {
    if (getEnv().DATABASE_MODE !== "per_institute")
      return withAllTenants(() => handler(request, ...rest));
    const institutes = await listInstituteDatabases(getControlDb());
    const answers: Record<string, unknown>[] = [];
    let last: Response | null = null;
    for (const institute of institutes) {
      const response = await withInstituteDatabase(institute.databaseName, () =>
        withAllTenants(() => handler(request.clone(), ...rest)),
      );
      if (options.until) {
        if (await options.until(response.clone())) return response;
        last = response;
        continue;
      }
      if (!response.ok) return response;
      const body = (await response.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      answers.push({ institute: institute.slug, ...body });
    }
    if (options.until)
      return (
        last ??
        Response.json({ error: "not_found" }, { status: 404, headers: noStore })
      );
    return Response.json({ institutes: answers }, { headers: noStore });
  };
}

/** `until` helpers. */
export const outcomeIsNot =
  (...outcomes: string[]) =>
  async (response: Response) => {
    if (!response.ok)
      return response.status !== 404 && response.status !== 400 ? true : false;
    const body = (await response.json().catch(() => ({}))) as {
      outcome?: string;
    };
    return !outcomes.includes(body.outcome ?? "");
  };
export const statusIs = (status: number) => async (response: Response) =>
  response.status === status;
export const statusIsNot = (status: number) => async (response: Response) =>
  response.status !== status;
