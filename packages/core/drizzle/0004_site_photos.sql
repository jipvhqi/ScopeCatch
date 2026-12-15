CREATE TABLE "site_photos" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"note_id" text,
	"uploaded_by" text NOT NULL,
	"taken_on" date NOT NULL,
	"caption" text NOT NULL,
	"media_type" text NOT NULL,
	"data" "bytea" NOT NULL,
	"original_sha256" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "site_photos" ADD CONSTRAINT "site_photos_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_photos" ADD CONSTRAINT "site_photos_note_id_site_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."site_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_photos" ADD CONSTRAINT "site_photos_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "site_photos_original_uq" ON "site_photos" USING btree ("project_id","original_sha256");