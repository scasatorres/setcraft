CREATE TABLE "exports" (
	"set_id" uuid PRIMARY KEY NOT NULL,
	"playlist_id" text,
	"state" text DEFAULT 'partial' NOT NULL,
	"claimed_at" timestamp with time zone,
	"exported_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "spotify_tokens" ADD COLUMN "scope" text;--> statement-breakpoint
ALTER TABLE "exports" ADD CONSTRAINT "exports_set_id_sets_id_fk" FOREIGN KEY ("set_id") REFERENCES "public"."sets"("id") ON DELETE cascade ON UPDATE no action;