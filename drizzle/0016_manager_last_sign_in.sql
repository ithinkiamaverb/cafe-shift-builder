ALTER TABLE "managers" ADD COLUMN "last_sign_in_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "managers" ADD COLUMN "last_seen_at" timestamp with time zone;--> statement-breakpoint
-- Start from what is already known: each manager's newest login still on file.
UPDATE "managers" m SET "last_sign_in_at" = s.latest
FROM (SELECT manager_id, max(created_at) AS latest FROM "sessions" GROUP BY manager_id) s
WHERE s.manager_id = m.id AND m."last_sign_in_at" IS NULL;
