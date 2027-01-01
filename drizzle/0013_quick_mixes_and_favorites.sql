CREATE TABLE "oneshot_favorites" (
	"position" smallint PRIMARY KEY NOT NULL,
	"set_id" uuid NOT NULL,
	"slot_index" smallint NOT NULL,
	CONSTRAINT "oneshot_favorites_position_check" CHECK ("oneshot_favorites"."position" BETWEEN 1 AND 6)
);
--> statement-breakpoint
ALTER TABLE "scene_mix_presets" ADD COLUMN "active_tracks" jsonb;--> statement-breakpoint
ALTER TABLE "scene_mix_presets" ADD COLUMN "position" smallint;--> statement-breakpoint
ALTER TABLE "oneshot_favorites" ADD CONSTRAINT "oneshot_favorites_set_id_slot_index_oneshot_slots_set_id_slot_index_fk" FOREIGN KEY ("set_id","slot_index") REFERENCES "public"."oneshot_slots"("set_id","slot_index") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_mix_presets" ADD CONSTRAINT "scene_mix_presets_position_check" CHECK ("scene_mix_presets"."position" BETWEEN 1 AND 5);--> statement-breakpoint
-- The first five mixes a scene already has go straight onto its quick-mix keys.
-- Names and levels are left exactly as they were.
UPDATE "scene_mix_presets" SET "position" = "ranked"."n"
FROM (
	SELECT "id", row_number() OVER (PARTITION BY "scene_id" ORDER BY "created_at", "id") AS "n"
	FROM "scene_mix_presets"
) AS "ranked"
WHERE "ranked"."id" = "scene_mix_presets"."id" AND "ranked"."n" <= 5;
