ALTER TABLE "students" ADD COLUMN "membership_id" uuid;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "public"."tenant_memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_tenant_membership_key" UNIQUE("tenant_id","membership_id");--> statement-breakpoint
-- Hand-written (Phase 47, ADR-0055): one sign-in is a guardian's OR a student's in an institute, never both, so the
-- parent and student portals can never resolve the same person to two identities.
CREATE FUNCTION portal_identity_exclusive() RETURNS trigger AS $$
BEGIN
  IF NEW.membership_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'students' AND EXISTS (
       SELECT 1 FROM guardians WHERE tenant_id = NEW.tenant_id AND membership_id = NEW.membership_id) THEN
    RAISE EXCEPTION 'this sign-in already belongs to a guardian'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_identity_exclusive';
  END IF;
  IF TG_TABLE_NAME = 'guardians' AND EXISTS (
       SELECT 1 FROM students WHERE tenant_id = NEW.tenant_id AND membership_id = NEW.membership_id) THEN
    RAISE EXCEPTION 'this sign-in already belongs to a student'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_identity_exclusive';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER students_portal_identity BEFORE INSERT OR UPDATE OF membership_id ON students
  FOR EACH ROW EXECUTE FUNCTION portal_identity_exclusive();
--> statement-breakpoint
CREATE TRIGGER guardians_portal_identity BEFORE INSERT OR UPDATE OF membership_id ON guardians
  FOR EACH ROW EXECUTE FUNCTION portal_identity_exclusive();
