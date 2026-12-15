ALTER TABLE "change_orders" ALTER COLUMN "schedule_impact_days" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "change_orders" ALTER COLUMN "schedule_impact_days" DROP NOT NULL;