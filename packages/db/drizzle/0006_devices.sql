CREATE TABLE "devices" (
	"id" text PRIMARY KEY NOT NULL,
	"room_id" text NOT NULL,
	"handle" text NOT NULL,
	"name" text NOT NULL,
	"app" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "devices_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_room_id_handle_participants_room_id_handle_fk" FOREIGN KEY ("room_id","handle") REFERENCES "public"."participants"("room_id","handle") ON DELETE cascade ON UPDATE no action;