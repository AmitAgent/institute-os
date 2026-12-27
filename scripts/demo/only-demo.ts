/** Refuses every database address but the demo's own: this Mac, institute_os_demo, nothing hidden in the options. */
export function assertDemoUrl(value: string | undefined): string {
  let url: URL | null = null;
  try {
    url = new URL(value ?? "");
  } catch {
    // Refused below.
  }
  if (
    !url ||
    !/^postgres(ql)?:$/.test(url.protocol) ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    url.pathname !== "/institute_os_demo" ||
    url.search !== ""
  )
    throw new Error(
      "Refused: only the database institute_os_demo on this Mac may be migrated here.",
    );
  return url.href;
}
