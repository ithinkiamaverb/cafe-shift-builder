ALTER TABLE "publish_log" ADD COLUMN "attempted" integer;--> statement-breakpoint
ALTER TABLE "publish_log" ADD COLUMN "failed" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "publish_log" ADD COLUMN "errors" jsonb DEFAULT '[]'::jsonb NOT NULL;