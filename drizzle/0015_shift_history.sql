CREATE TABLE "shift_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"shift_id" uuid NOT NULL,
	"schedule_id" integer,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text,
	"action" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"changed" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "changed_by" text;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "changed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "shift_history_shift_idx" ON "shift_history" USING btree ("shift_id","at");--> statement-breakpoint
CREATE INDEX "shift_history_schedule_idx" ON "shift_history" USING btree ("schedule_id","at");--> statement-breakpoint
CREATE OR REPLACE FUNCTION shifts_history_fn() RETURNS trigger AS $fn$
DECLARE
  b jsonb := NULL;
  a jsonb := NULL;
  who text := NULL;
  fields jsonb := '[]'::jsonb;
BEGIN
  -- History must never stop a shift from being saved: any failure in here is swallowed.
  BEGIN
    IF TG_OP <> 'INSERT' THEN
      b := jsonb_build_object(
        'employee_id', OLD.employee_id,
        'employee_name', (SELECT display_name FROM employees WHERE id = OLD.employee_id),
        'square_job_id', OLD.square_job_id, 'start_at', OLD.start_at, 'end_at', OLD.end_at,
        'break_min', OLD.break_min, 'note', OLD.note, 'status', OLD.status, 'deleted', OLD.deleted,
        'schedule_id', OLD.schedule_id, 'square_shift_id', OLD.square_shift_id);
    END IF;
    IF TG_OP <> 'DELETE' THEN
      a := jsonb_build_object(
        'employee_id', NEW.employee_id,
        'employee_name', (SELECT display_name FROM employees WHERE id = NEW.employee_id),
        'square_job_id', NEW.square_job_id, 'start_at', NEW.start_at, 'end_at', NEW.end_at,
        'break_min', NEW.break_min, 'note', NEW.note, 'status', NEW.status, 'deleted', NEW.deleted,
        'schedule_id', NEW.schedule_id, 'square_shift_id', NEW.square_shift_id);
    END IF;

    IF TG_OP = 'INSERT' THEN
      INSERT INTO shift_history (shift_id, schedule_id, actor, action, before, after, changed)
      VALUES (NEW.id, NEW.schedule_id, NEW.changed_by, 'created', NULL, a, '[]'::jsonb);
    ELSIF TG_OP = 'UPDATE' THEN
      SELECT coalesce(jsonb_agg(k ORDER BY k), '[]'::jsonb) INTO fields
      FROM jsonb_object_keys(a) AS k
      WHERE k <> 'employee_name' AND (a -> k) IS DISTINCT FROM (b -> k);
      IF jsonb_array_length(fields) > 0 THEN
        -- the name counts only when this write stamped it (changed_at moved)
        IF NEW.changed_at IS DISTINCT FROM OLD.changed_at THEN who := NEW.changed_by; END IF;
        INSERT INTO shift_history (shift_id, schedule_id, actor, action, before, after, changed)
        VALUES (NEW.id, NEW.schedule_id, who, 'changed', b, a, fields);
      END IF;
    ELSE
      -- a delete carries no new row: removeShifts() stamps the row 'del:<name>' just before deleting it
      IF OLD.changed_by LIKE 'del:%' THEN who := substr(OLD.changed_by, 5); END IF;
      INSERT INTO shift_history (shift_id, schedule_id, actor, action, before, after, changed)
      VALUES (OLD.id, OLD.schedule_id, who, 'deleted', b, NULL, '[]'::jsonb);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'shift_history: change not recorded (%)', SQLERRM;
  END;
  RETURN NULL;
END;
$fn$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS shifts_history_trg ON shifts;
--> statement-breakpoint
CREATE TRIGGER shifts_history_trg AFTER INSERT OR UPDATE OR DELETE ON shifts
FOR EACH ROW EXECUTE FUNCTION shifts_history_fn();
