ALTER TABLE "set_tracks" ADD COLUMN "id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "set_tracks" ADD COLUMN "home_phase" integer;--> statement-breakpoint
ALTER TABLE "set_tracks" ADD COLUMN "pinned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "set_tracks" ADD COLUMN "removed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sets" ADD COLUMN "revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "set_tracks" ADD CONSTRAINT "set_tracks_id_unique" UNIQUE("id");