CREATE TABLE "dataset_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"dataset" text NOT NULL,
	"source_url" text NOT NULL,
	"retrieved" date NOT NULL,
	"sha256" text NOT NULL,
	"row_count" integer NOT NULL,
	"loaded_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dataset_versions_dataset_sha256_key" UNIQUE("dataset","sha256"),
	CONSTRAINT "dataset_versions_dataset_check" CHECK ("dataset_versions"."dataset" IN ('geonames-postal', 'japanpost-roman')),
	CONSTRAINT "dataset_versions_sha256_check" CHECK ("dataset_versions"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "dataset_versions_row_count_check" CHECK ("dataset_versions"."row_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "geonames_postal" (
	"country" text NOT NULL,
	"postcode" text NOT NULL,
	"postcode_key" text NOT NULL,
	"place" text NOT NULL,
	"admin1_name" text,
	"admin1_code" text,
	"admin2_name" text,
	"admin2_code" text,
	"admin3_name" text,
	"admin3_code" text,
	"dataset_version" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jp_post" (
	"postcode" text NOT NULL,
	"prefecture_kanji" text NOT NULL,
	"city_kanji" text NOT NULL,
	"town_kanji" text NOT NULL,
	"prefecture_roman" text NOT NULL,
	"city_roman" text NOT NULL,
	"town_roman" text NOT NULL,
	"dataset_version" text NOT NULL,
	CONSTRAINT "jp_post_postcode_check" CHECK ("jp_post"."postcode" ~ '^[0-9]{7}$')
);
--> statement-breakpoint
ALTER TABLE "geonames_postal" ADD CONSTRAINT "geonames_postal_dataset_version_fkey" FOREIGN KEY ("dataset_version") REFERENCES "public"."dataset_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jp_post" ADD CONSTRAINT "jp_post_dataset_version_fkey" FOREIGN KEY ("dataset_version") REFERENCES "public"."dataset_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "geonames_postal_country_postcode_idx" ON "geonames_postal" USING btree ("country","postcode_key");--> statement-breakpoint
CREATE INDEX "jp_post_postcode_idx" ON "jp_post" USING btree ("postcode");--> statement-breakpoint
-- M2-11, hand-written below: the restricted app role reads the reference datasets and never writes
-- them. 0006's default privileges grant it SELECT, INSERT, UPDATE and DELETE on every new table, so
-- the writes are revoked here; `make seed-datasets` runs as the owner role. No role, no change.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fourx35_app') THEN
    GRANT SELECT ON dataset_versions, geonames_postal, jp_post TO fourx35_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON dataset_versions, geonames_postal, jp_post
      FROM fourx35_app;
  END IF;
END;
$$;
