CREATE TABLE "reference_artists" (
	"user_id" uuid NOT NULL,
	"profile" text NOT NULL,
	"artist_id" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "reference_artists_user_id_profile_artist_id_pk" PRIMARY KEY("user_id","profile","artist_id")
);
--> statement-breakpoint
ALTER TABLE "reference_artists" ADD CONSTRAINT "reference_artists_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;