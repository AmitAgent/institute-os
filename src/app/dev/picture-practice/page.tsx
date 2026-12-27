import { notFound } from "next/navigation";
import { connection } from "next/server";
import { devPagesAllowed } from "@/lib/dev-pages";
import { PicturePracticeDemo } from "./picture-practice-demo";

// Development-only, like /dev/components: src/middleware.ts also returns a 404 unless APP_ENV is local or test.
export default async function PicturePracticePage() {
  // Decided for each request, never while building.
  await connection();
  if (!devPagesAllowed()) notFound();
  return <PicturePracticeDemo />;
}
