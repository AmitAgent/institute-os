/**
 * Integration test databases are copied from one database migrated once per run (global-setup.ts). Copying takes
 * a fraction of a second and almost no locks; migrating every test database at once from empty ran PostgreSQL out
 * of lock memory once the schema grew past ~90 migrations. Without the template (a single file run by hand), each
 * test database starts empty and its own migrate builds it as before.
 */
export const templateClause = () => {
  const name = process.env.INTEGRATION_TEMPLATE_DB;
  return name && /^[a-z0-9_]+$/.test(name) ? ` TEMPLATE "${name}"` : "";
};
