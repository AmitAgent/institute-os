# Reporting: dashboard, Command Centre and owner reports (Phases 28 and 45)

| Where                                     | What                                                                  |
| ----------------------------------------- | --------------------------------------------------------------------- |
| `src/modules/reporting/dashboard.ts`      | Phase 28 dashboard filter, student and attendance cards               |
| `src/modules/reporting/finance.ts`        | Dashboard finance and work cards (the 18B finance reports)            |
| `src/modules/reporting/command-centre.ts` | Missing registers, missing marks, teachers today, admissions, results |
| `src/modules/reporting/charts.ts`         | Series for charts: attendance %, strength, enrollments, funnel        |
| `src/modules/reporting/owner-report.ts`   | Daily and monthly owner report, CSV rows, audited export              |
| `src/components/reporting/charts.tsx`     | Server SVG charts with a table fallback                               |
| `src/app/(admin)/admin/command-centre/`   | The Command Centre                                                    |
| `src/app/(admin)/admin/reports/`          | Owner reports and `export/route.ts`                                   |

Rules to keep (ADR-0054):

- `reports.view` opens the screens; every card and section also checks its own module permission and returns
  `null` without it. Add a card the same way.
- Scope every raw query with `branchScopeSql` (and `programScopeSql`), and always filter by `tenant_id`.
- Reuse an existing report function before writing a new query for the same figure.
- Exports go through `exportOwnerReport`, which audits the filter and never the figures or names.
- A chart always has a text summary and the table fallback; a day with no data is a gap, never zero.
