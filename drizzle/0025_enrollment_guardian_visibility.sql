-- Phase 19A.2 (ADR-0025): whether a student's verified guardians see an enrollment in the parent portal.
-- Existing enrollments become visible (default true), matching the verified links staff already approved.
-- Down path (not run automatically): drizzle/down/0025_enrollment_guardian_visibility.down.sql
ALTER TABLE "student_enrollments" ADD COLUMN "visible_to_guardians" boolean DEFAULT true NOT NULL;