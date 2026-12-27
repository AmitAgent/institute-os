import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { devPagesAllowed } from "@/lib/dev-pages";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { Table } from "@/components/ui/table";
import { DialogDemo } from "./dialog-demo";

// Development-only showcase. src/middleware.ts returns a 404 for /dev/* unless APP_ENV is local or test;
// notFound() here is a second layer of protection.
export default async function ComponentShowcase() {
  // Decided for each request, never while building.
  await connection();
  if (!devPagesAllowed()) notFound();
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-8 p-6">
      <PageHeader title="Component showcase" />
      <section className="flex flex-wrap gap-3">
        <Button>Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="danger">Danger</Button>
        <Button disabled>Disabled</Button>
        <DialogDemo />
      </section>
      <section className="flex flex-col gap-4">
        <FormField label="Full name" hint="As written on the school record." />
        <FormField label="Phone" error="Enter a 10-digit number." />
      </section>
      <section className="flex flex-col gap-3">
        <Alert variant="info">Info message</Alert>
        <Alert variant="success">Success message</Alert>
        <Alert variant="warning">Warning message</Alert>
        <Alert variant="error" title="Error">
          Error message
        </Alert>
      </section>
      <section className="flex flex-col gap-6">
        <Table
          caption="Example table"
          headers={["Name", "Class"]}
          rows={[
            ["Sample A", "9"],
            ["Sample B", "10"],
          ]}
        />
        <Table caption="Empty table" headers={["Name"]} rows={[]} />
        <LoadingState />
        <EmptyState />
        <ErrorState />
      </section>
    </main>
  );
}
