CREATE TABLE "title_alias" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"slug" text NOT NULL,
	"movie_id" uuid,
	"series_id" uuid,
	"automatic" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "title_alias_kind_slug_unique" UNIQUE("kind","slug")
);
--> statement-breakpoint
CREATE TABLE "title_separation" (
	"kind" text NOT NULL,
	"slug_a" text NOT NULL,
	"slug_b" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "title_separation_kind_slug_a_slug_b_pk" PRIMARY KEY("kind","slug_a","slug_b")
);
--> statement-breakpoint
ALTER TABLE "title_alias" ADD CONSTRAINT "title_alias_movie_id_movie_id_fk" FOREIGN KEY ("movie_id") REFERENCES "public"."movie"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_alias" ADD CONSTRAINT "title_alias_series_id_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."series"("id") ON DELETE cascade ON UPDATE no action;