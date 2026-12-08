ALTER TABLE "picks" ADD COLUMN "triple" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "chips" boolean DEFAULT true NOT NULL;--> statement-breakpoint
-- Seasons played before the chip existed keep their results as they were.
UPDATE "seasons" SET "chips" = false WHERE "year" <= 2026;