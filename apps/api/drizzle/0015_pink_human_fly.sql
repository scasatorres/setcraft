ALTER TABLE "tracks" ADD COLUMN "fetched_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "tried_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "set_tracks_track_id_index" ON "set_tracks" USING btree ("track_id");--> statement-breakpoint
CREATE INDEX "tracks_fetched_at_index" ON "tracks" USING btree ("fetched_at");