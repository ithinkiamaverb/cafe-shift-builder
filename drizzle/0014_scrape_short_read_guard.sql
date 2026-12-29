CREATE TABLE "scrape_snapshots" (
	"id" serial PRIMARY KEY NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"time_off_found" integer NOT NULL,
	"availability_people" integer NOT NULL,
	"short_read" boolean DEFAULT false NOT NULL,
	"time_off" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"availability" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "time_off" ADD COLUMN "missed_runs" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "scrape_snapshots_taken_idx" ON "scrape_snapshots" USING btree ("taken_at");