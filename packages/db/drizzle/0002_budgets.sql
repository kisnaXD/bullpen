CREATE TABLE "usage" (
	"room_id" text NOT NULL,
	"handle" text NOT NULL,
	"day" date NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	"budget_notice_posted" boolean DEFAULT false NOT NULL,
	CONSTRAINT "usage_room_id_handle_day_pk" PRIMARY KEY("room_id","handle","day")
);
--> statement-breakpoint
ALTER TABLE "participants" ADD COLUMN "budget_tokens" integer;--> statement-breakpoint
ALTER TABLE "usage" ADD CONSTRAINT "usage_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;