CREATE TABLE "experiences_item_claims" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"item_id" text NOT NULL,
	"kind" text NOT NULL,
	"quote" text NOT NULL,
	"phrase" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"origin" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "experiences_items" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"parent_id" text,
	"position" integer DEFAULT 0 NOT NULL,
	"start_month" text,
	"end_month" text,
	"is_ongoing" boolean DEFAULT false NOT NULL,
	"details" jsonb NOT NULL,
	"confirmed_at" timestamp with time zone,
	"source" text DEFAULT 'manual' NOT NULL,
	"content_version" integer DEFAULT 0 NOT NULL,
	"track_scopes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"moved_from" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "experiences_interviews" ADD COLUMN "item_id" text;--> statement-breakpoint
ALTER TABLE "experiences_item_claims" ADD CONSTRAINT "experiences_item_claims_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiences_item_claims" ADD CONSTRAINT "experiences_item_claims_item_id_experiences_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."experiences_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiences_items" ADD CONSTRAINT "experiences_items_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiences_items" ADD CONSTRAINT "experiences_items_parent_id_experiences_items_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."experiences_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "experiences_item_claims_user_idx" ON "experiences_item_claims" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "experiences_item_claims_item_idx" ON "experiences_item_claims" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "experiences_items_user_idx" ON "experiences_items" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "experiences_items_parent_idx" ON "experiences_items" USING btree ("parent_id");--> statement-breakpoint
ALTER TABLE "experiences_interviews" ADD CONSTRAINT "experiences_interviews_item_id_experiences_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."experiences_items"("id") ON DELETE cascade ON UPDATE no action;