ALTER TABLE "guardians" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "gender" text;--> statement-breakpoint
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_email_valid" CHECK ("guardians"."email" IS NULL OR ("guardians"."email" = lower("guardians"."email") AND "guardians"."email" ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' AND char_length("guardians"."email") <= 254));--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_gender_valid" CHECK ("students"."gender" IS NULL OR "students"."gender" IN ('female', 'male', 'other'));