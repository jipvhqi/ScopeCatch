CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE TYPE "public"."past_job_outcome" AS ENUM('billed', 'not_billed', 'declined');--> statement-breakpoint
CREATE TABLE "past_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"change_order_id" text,
	"job" text NOT NULL,
	"closed_on" date NOT NULL,
	"situation" text NOT NULL,
	"handling" text NOT NULL,
	"outcome" "past_job_outcome" NOT NULL,
	"embedding" vector(384)
);
--> statement-breakpoint
ALTER TABLE "past_jobs" ADD CONSTRAINT "past_jobs_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "past_jobs" ADD CONSTRAINT "past_jobs_change_order_id_change_orders_id_fk" FOREIGN KEY ("change_order_id") REFERENCES "public"."change_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "past_jobs_org_idx" ON "past_jobs" USING btree ("org_id");
