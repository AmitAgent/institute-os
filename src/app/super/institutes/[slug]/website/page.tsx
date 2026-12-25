import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/organisation/action-form";
import { PhotoForm } from "@/components/super/photo-form";
import { SuperHeader } from "@/app/super/_components/super-header";
import { WEBSITE_TEMPLATES } from "@/lib/db/schema";
import { messages } from "@/lib/messages";
import { InstituteNotFoundError } from "@/modules/super-admin/institutes";
import { requireProvider } from "@/modules/super-admin/session";
import { getInstituteWebsite } from "@/modules/super-admin/website";
import {
  addPhotoAction,
  mainPhotoAction,
  removePhotoAction,
  saveTemplateAction,
} from "./actions";

const m = messages.superAdmin;
const w = m.website;

export default async function WebsitePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const provider = await requireProvider();
  const { slug } = await params;
  const site = await getInstituteWebsite(slug).catch((error: unknown) => {
    if (error instanceof InstituteNotFoundError) notFound();
    throw error;
  });
  const base = `/super/institutes/${site.slug}`;
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex flex-col gap-8">
        <div className="flex flex-col gap-2">
          <Link
            href={base}
            className="inline-flex min-h-11 items-center self-start underline"
          >
            {m.branding.back.replace("{name}", site.name)}
          </Link>
          <h1 className="text-2xl font-semibold">{w.title}</h1>
          <p className="text-slate-700">{w.intro}</p>
        </div>
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{w.template}</h2>
          <ActionForm
            key={site.template}
            action={saveTemplateAction}
            submitLabel={w.saveTemplate}
            pendingLabel={w.savingTemplate}
          >
            <input type="hidden" name="slug" value={site.slug} />
            <div
              role="radiogroup"
              aria-label={w.template}
              className="grid gap-4 md:grid-cols-3"
            >
              {WEBSITE_TEMPLATES.map((t) => (
                <div
                  key={t}
                  className="flex flex-col gap-2 rounded-lg border border-slate-300 p-4"
                >
                  <label className="flex min-h-11 items-center gap-2 font-semibold">
                    <input
                      type="radio"
                      name="template"
                      value={t}
                      defaultChecked={t === site.template}
                    />
                    {w.templates[t]}
                  </label>
                  <p className="text-slate-700">{w.templateHints[t]}</p>
                  <Link
                    href={`${base}/website/preview/${t}`}
                    className="inline-flex min-h-11 items-center underline"
                  >
                    {w.preview.replace("{template}", w.templates[t])}
                  </Link>
                </div>
              ))}
            </div>
          </ActionForm>
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{w.photos}</h2>
          <p className="text-slate-700">{w.photosIntro}</p>
          {site.photos.length ? (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {site.photos.map((photo, i) => (
                <li
                  key={photo.id}
                  className="flex flex-col gap-3 rounded-lg border border-slate-300 p-3"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- a guarded route */}
                  <img
                    src={`${base}/photos/${photo.file}`}
                    alt=""
                    className="aspect-[4/3] w-full rounded object-cover"
                  />
                  <p>{photo.description}</p>
                  {i === 0 ? (
                    <p className="font-semibold">{w.main}</p>
                  ) : (
                    <ActionForm
                      action={mainPhotoAction}
                      submitLabel={w.makeMain}
                      pendingLabel={w.working}
                      variant="secondary"
                    >
                      <input type="hidden" name="slug" value={site.slug} />
                      <input type="hidden" name="photoId" value={photo.id} />
                    </ActionForm>
                  )}
                  <ActionForm
                    action={removePhotoAction}
                    submitLabel={w.remove}
                    pendingLabel={w.working}
                    variant="danger"
                    className="flex flex-col gap-2"
                  >
                    <input type="hidden" name="slug" value={site.slug} />
                    <input type="hidden" name="photoId" value={photo.id} />
                    <label className="flex min-h-11 items-center gap-2">
                      <input
                        type="checkbox"
                        name="confirm"
                        value="yes"
                        required
                      />
                      {w.removeConfirm}
                    </label>
                  </ActionForm>
                </li>
              ))}
            </ul>
          ) : (
            <p>{w.noPhotos}</p>
          )}
        </section>
        <section className="flex max-w-xl flex-col gap-3 rounded-lg border border-slate-300 p-4">
          <h2 className="text-xl font-semibold">{w.add}</h2>
          <PhotoForm action={addPhotoAction} slug={site.slug} />
        </section>
      </main>
    </>
  );
}
