CREATE TABLE "artists" (
	"spotify_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"loaded_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "set_phases" (
	"set_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"key" text NOT NULL,
	"minutes" integer NOT NULL,
	"bpm_from" integer NOT NULL,
	"bpm_to" integer NOT NULL,
	CONSTRAINT "set_phases_set_id_position_pk" PRIMARY KEY("set_id","position")
);
--> statement-breakpoint
CREATE TABLE "set_tracks" (
	"set_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"phase_position" integer NOT NULL,
	"track_id" text,
	"bpm" real,
	"camelot" text,
	"gap_reason" text,
	"gap_bpm_from" integer,
	"gap_bpm_to" integer,
	CONSTRAINT "set_tracks_set_id_position_pk" PRIMARY KEY("set_id","position")
);
--> statement-breakpoint
CREATE TABLE "sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"profile" text NOT NULL,
	"duration" integer NOT NULL,
	"bpm" integer NOT NULL,
	"seed" integer NOT NULL,
	"artist_ids" text[] NOT NULL,
	"missing_artist_ids" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "track_artists" (
	"track_id" text NOT NULL,
	"artist_id" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "track_artists_track_id_artist_id_pk" PRIMARY KEY("track_id","artist_id")
);
--> statement-breakpoint
CREATE TABLE "tracks" (
	"spotify_id" text PRIMARY KEY NOT NULL,
	"isrc" text,
	"title" text NOT NULL,
	"title_key" text NOT NULL,
	"duration_ms" integer,
	"bpm" real,
	"key" integer,
	"mode" integer,
	"energy" real,
	"popularity" integer NOT NULL,
	"source" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "set_phases" ADD CONSTRAINT "set_phases_set_id_sets_id_fk" FOREIGN KEY ("set_id") REFERENCES "public"."sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "set_tracks" ADD CONSTRAINT "set_tracks_set_id_sets_id_fk" FOREIGN KEY ("set_id") REFERENCES "public"."sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "set_tracks" ADD CONSTRAINT "set_tracks_track_id_tracks_spotify_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("spotify_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sets" ADD CONSTRAINT "sets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_artists" ADD CONSTRAINT "track_artists_track_id_tracks_spotify_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("spotify_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_artists" ADD CONSTRAINT "track_artists_artist_id_artists_spotify_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("spotify_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sets_user_id_index" ON "sets" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "track_artists_artist_id_index" ON "track_artists" USING btree ("artist_id");