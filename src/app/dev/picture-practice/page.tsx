import { notFound } from "next/navigation";
import { PicturePracticeDemo } from "./picture-practice-demo";

// Development-only, like /dev/components: src/middleware.ts also returns a 404 for /dev/* in production.
export default function PicturePracticePage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <PicturePracticeDemo />;
}
