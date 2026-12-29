CREATE TABLE "day_notes" (
	"id" serial PRIMARY KEY NOT NULL,
	"location_id" text NOT NULL,
	"date" date NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "longitude" double precision;--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "target_labor_pct" integer;--> statement-breakpoint
ALTER TABLE "day_notes" ADD CONSTRAINT "day_notes_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "day_notes_loc_date_idx" ON "day_notes" USING btree ("location_id","date");