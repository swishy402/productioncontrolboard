CREATE TABLE IF NOT EXISTS "app_state" (
	"key" text PRIMARY KEY,
	"data" jsonb DEFAULT '{}' NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
