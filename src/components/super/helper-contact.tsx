import Link from "next/link";
import { messages } from "@/lib/messages";

const m = messages.superAdmin.helper;
const button =
  "inline-flex min-h-11 items-center rounded-md border border-slate-500 px-4 font-semibold";

/** One tap to call or WhatsApp a helper. */
export function HelperContact({
  helper,
}: {
  helper: { number: number; name: string; phone: string };
}) {
  return (
    <div className="flex flex-col gap-2">
      <Link
        href={`/super/helpers/${helper.number}`}
        className="inline-flex min-h-11 items-center self-start font-semibold underline"
      >
        {helper.name} (#{helper.number})
      </Link>
      <div className="flex flex-wrap gap-3">
        <a className={button} href={`tel:+${helper.phone}`}>
          {m.call.replace("{name}", helper.name)}
        </a>
        <a
          className={button}
          href={`https://wa.me/${helper.phone}`}
          target="_blank"
          rel="noreferrer"
        >
          {m.whatsapp.replace("{name}", helper.name)}
        </a>
      </div>
    </div>
  );
}
