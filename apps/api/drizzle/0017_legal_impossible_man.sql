CREATE TABLE "track_votes" (
	"user_id" uuid NOT NULL,
	"track_id" text NOT NULL,
	"value" integer NOT NULL,
	"name" text NOT NULL,
	"artists" text[] NOT NULL,
	"artist_ids" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_votes_user_id_track_id_pk" PRIMARY KEY("user_id","track_id")
);
--> statement-breakpoint
ALTER TABLE "track_votes" ADD CONSTRAINT "track_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;