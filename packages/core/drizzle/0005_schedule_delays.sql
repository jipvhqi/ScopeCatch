CREATE TYPE "public"."delay_status" AS ENUM('proposed', 'applied', 'dismissed');--> statement-breakpoint
CREATE TABLE "schedule_delays" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"task_id" text NOT NULL,
	"added_work_days" integer NOT NULL,
	"cause" text NOT NULL,
	"note_id" text NOT NULL,
	"quote" text NOT NULL,
	"status" "delay_status" DEFAULT 'proposed' NOT NULL,
	"decided_by" text,
	CONSTRAINT "schedule_delays_days_positive" CHECK ("schedule_delays"."added_work_days" > 0),
	CONSTRAINT "schedule_delays_decided_by" CHECK ("schedule_delays"."status" = 'proposed' or "schedule_delays"."decided_by" is not null)
);
--> statement-breakpoint
ALTER TABLE "schedule_delays" ADD CONSTRAINT "schedule_delays_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_delays" ADD CONSTRAINT "schedule_delays_task_id_schedule_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."schedule_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_delays" ADD CONSTRAINT "schedule_delays_note_id_site_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."site_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_delays" ADD CONSTRAINT "schedule_delays_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "schedule_delays_project_idx" ON "schedule_delays" USING btree ("project_id");