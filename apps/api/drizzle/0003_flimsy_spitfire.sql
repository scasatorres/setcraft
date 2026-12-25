ALTER TABLE "usage_counters" DROP CONSTRAINT "usage_counters_key_window_start_pk";--> statement-breakpoint
ALTER TABLE "usage_counters" ADD COLUMN "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
CREATE INDEX "usage_counters_key_window_start_index" ON "usage_counters" USING btree ("key","window_start");