CREATE TABLE "track_overrides" (
	"user_id" uuid NOT NULL,
	"track_id" text NOT NULL,
	"bpm" double precision,
	"camelot" text,
	CONSTRAINT "track_overrides_user_id_track_id_pk" PRIMARY KEY("user_id","track_id")
);
--> statement-breakpoint
ALTER TABLE "track_overrides" ADD CONSTRAINT "track_overrides_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;