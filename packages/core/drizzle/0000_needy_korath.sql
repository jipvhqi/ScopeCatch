CREATE TYPE "public"."change_order_status" AS ENUM('draft', 'approved', 'sent', 'accepted', 'declined', 'void');--> statement-breakpoint
CREATE TYPE "public"."cost_category" AS ENUM('labor', 'material', 'subcontract');--> statement-breakpoint
CREATE TYPE "public"."estimate_status" AS ENUM('draft', 'signed', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."project_kind" AS ENUM('remodel', 'new_construction', 'interior_design');--> statement-breakpoint
CREATE TYPE "public"."unit" AS ENUM('SF', 'LF', 'EA', 'HR', 'CY', 'SQ');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('owner', 'project_manager', 'field');--> statement-breakpoint
CREATE TABLE "change_order_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"position" integer NOT NULL,
	"cost_item_id" text,
	"description" text NOT NULL,
	"area" text,
	"unit" "unit" NOT NULL,
	"quantity_milli" integer NOT NULL,
	"unit_cost_cents" integer NOT NULL,
	"markup_bps" integer NOT NULL,
	"taxable" boolean NOT NULL,
	"change_order_id" text NOT NULL,
	"citations" jsonb NOT NULL,
	CONSTRAINT "change_order_lines_quantity_nonzero" CHECK ("change_order_lines"."quantity_milli" <> 0)
);
--> statement-breakpoint
CREATE TABLE "change_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"reason" text NOT NULL,
	"status" "change_order_status" DEFAULT 'draft' NOT NULL,
	"schedule_impact_days" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	CONSTRAINT "change_orders_approval_required" CHECK ("change_orders"."status" in ('draft', 'void') or ("change_orders"."approved_by" is not null and "change_orders"."approved_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "contract_clauses" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"section" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cost_items" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"category" "cost_category" NOT NULL,
	"unit" "unit" NOT NULL,
	"unit_cost_cents" integer NOT NULL,
	"taxable" boolean NOT NULL,
	CONSTRAINT "cost_items_cost_nonnegative" CHECK ("cost_items"."unit_cost_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "estimate_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"position" integer NOT NULL,
	"cost_item_id" text,
	"description" text NOT NULL,
	"area" text,
	"unit" "unit" NOT NULL,
	"quantity_milli" integer NOT NULL,
	"unit_cost_cents" integer NOT NULL,
	"markup_bps" integer NOT NULL,
	"taxable" boolean NOT NULL,
	"estimate_id" text NOT NULL,
	CONSTRAINT "estimate_lines_quantity_positive" CHECK ("estimate_lines"."quantity_milli" > 0)
);
--> statement-breakpoint
CREATE TABLE "estimates" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"version" integer NOT NULL,
	"status" "estimate_status" NOT NULL,
	"signed_on" date,
	CONSTRAINT "estimates_signed_has_date" CHECK ("estimates"."status" <> 'signed' or "estimates"."signed_on" is not null)
);
--> statement-breakpoint
CREATE TABLE "orgs" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" "project_kind" NOT NULL,
	"client_name" text NOT NULL,
	"markup_bps" integer NOT NULL,
	"tax_bps" integer NOT NULL,
	"return_markup_on_credits" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_rates_nonnegative" CHECK ("projects"."markup_bps" >= 0 and "projects"."tax_bps" >= 0)
);
--> statement-breakpoint
CREATE TABLE "schedule_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"starts_on" date NOT NULL,
	"work_days" integer NOT NULL,
	CONSTRAINT "schedule_tasks_days_positive" CHECK ("schedule_tasks"."work_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "site_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"author_id" text NOT NULL,
	"noted_on" date NOT NULL,
	"body" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_dependencies" (
	"task_id" text NOT NULL,
	"depends_on_id" text NOT NULL,
	CONSTRAINT "task_dependencies_task_id_depends_on_id_pk" PRIMARY KEY("task_id","depends_on_id"),
	CONSTRAINT "task_dependencies_not_self" CHECK ("task_dependencies"."task_id" <> "task_dependencies"."depends_on_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"role" "user_role" NOT NULL
);
--> statement-breakpoint
ALTER TABLE "change_order_lines" ADD CONSTRAINT "change_order_lines_cost_item_id_cost_items_id_fk" FOREIGN KEY ("cost_item_id") REFERENCES "public"."cost_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_order_lines" ADD CONSTRAINT "change_order_lines_change_order_id_change_orders_id_fk" FOREIGN KEY ("change_order_id") REFERENCES "public"."change_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_clauses" ADD CONSTRAINT "contract_clauses_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_items" ADD CONSTRAINT "cost_items_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimate_lines" ADD CONSTRAINT "estimate_lines_cost_item_id_cost_items_id_fk" FOREIGN KEY ("cost_item_id") REFERENCES "public"."cost_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimate_lines" ADD CONSTRAINT "estimate_lines_estimate_id_estimates_id_fk" FOREIGN KEY ("estimate_id") REFERENCES "public"."estimates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_tasks" ADD CONSTRAINT "schedule_tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_notes" ADD CONSTRAINT "site_notes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_notes" ADD CONSTRAINT "site_notes_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_dependencies" ADD CONSTRAINT "task_dependencies_task_id_schedule_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."schedule_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_dependencies" ADD CONSTRAINT "task_dependencies_depends_on_id_schedule_tasks_id_fk" FOREIGN KEY ("depends_on_id") REFERENCES "public"."schedule_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "change_order_lines_position_uq" ON "change_order_lines" USING btree ("change_order_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "change_orders_project_number_uq" ON "change_orders" USING btree ("project_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "contract_clauses_section_uq" ON "contract_clauses" USING btree ("project_id","section");--> statement-breakpoint
CREATE UNIQUE INDEX "cost_items_org_code_uq" ON "cost_items" USING btree ("org_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "estimate_lines_position_uq" ON "estimate_lines" USING btree ("estimate_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "estimates_project_version_uq" ON "estimates" USING btree ("project_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "estimates_one_signed_uq" ON "estimates" USING btree ("project_id") WHERE "estimates"."status" = 'signed';--> statement-breakpoint
CREATE INDEX "projects_org_idx" ON "projects" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "schedule_tasks_project_idx" ON "schedule_tasks" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "site_notes_project_idx" ON "site_notes" USING btree ("project_id");