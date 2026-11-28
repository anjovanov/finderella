ALTER TABLE "gateway" ADD COLUMN "managed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "site_settings" ADD COLUMN "setup_completed_at" timestamp with time zone;--> statement-breakpoint
-- A hub that already has an account was set up by hand: mark the first-run wizard done
-- (creating the settings row if it was never read).
INSERT INTO "site_settings" ("id", "setup_completed_at")
SELECT 'default', now() WHERE EXISTS (SELECT 1 FROM "user")
ON CONFLICT ("id") DO UPDATE SET "setup_completed_at" = now();
