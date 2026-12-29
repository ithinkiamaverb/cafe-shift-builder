CREATE TABLE "need_record" (
	"id" serial PRIMARY KEY NOT NULL,
	"publish_log_id" integer NOT NULL,
	"schedule_id" integer NOT NULL,
	"location_id" text NOT NULL,
	"work_area_id" integer NOT NULL,
	"slot_id" integer NOT NULL,
	"slot_label" text NOT NULL,
	"position_id" integer NOT NULL,
	"date" date NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"needed" boolean NOT NULL,
	"shift_id" text,
	"employee_id" text,
	"match_kind" text,
	"qualified" integer NOT NULL,
	"available" integer NOT NULL,
	"spare" integer NOT NULL,
	"pending_out" integer NOT NULL,
	"not_set" integer NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "need_record" ADD CONSTRAINT "need_record_publish_log_id_publish_log_id_fk" FOREIGN KEY ("publish_log_id") REFERENCES "public"."publish_log"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "need_record_area_date_idx" ON "need_record" USING btree ("work_area_id","date");--> statement-breakpoint
CREATE INDEX "need_record_publish_idx" ON "need_record" USING btree ("publish_log_id");