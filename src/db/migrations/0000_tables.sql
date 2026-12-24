CREATE TABLE "brands" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"brand" text NOT NULL,
	"phone" text NOT NULL,
	"next_seq" integer DEFAULT 1 NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"last_order_id" text,
	CONSTRAINT "conversations_brand_phone_pk" PRIMARY KEY("brand","phone")
);
--> statement-breakpoint
CREATE TABLE "decisions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"brand" text NOT NULL,
	"phone" text,
	"event_id" text,
	"order_id" text,
	"refund_id" uuid,
	"code" text NOT NULL,
	"decided_by" text NOT NULL,
	"policy_version" integer,
	"inputs" jsonb NOT NULL,
	"result" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "handovers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand" text NOT NULL,
	"phone" text NOT NULL,
	"reason" text NOT NULL,
	"order_id" text,
	"event_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_event_id" text NOT NULL,
	"times_asked" integer DEFAULT 1 NOT NULL,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"close_note" text
);
--> statement-breakpoint
CREATE TABLE "import_issues" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"line" integer NOT NULL,
	"brand" text NOT NULL,
	"order_id" text NOT NULL,
	"field" text NOT NULL,
	"result" text NOT NULL,
	"before" text NOT NULL,
	"after" text,
	"note" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"brand" text NOT NULL,
	"event_id" text NOT NULL,
	"phone" text NOT NULL,
	"seq" integer NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"text" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'received' NOT NULL,
	"language" text,
	"reply" text,
	"actions" jsonb,
	"finished_at" timestamp with time zone,
	CONSTRAINT "messages_brand_event_id_pk" PRIMARY KEY("brand","event_id")
);
--> statement-breakpoint
CREATE TABLE "model_calls" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"brand" text NOT NULL,
	"event_id" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"ok" boolean NOT NULL,
	"error" text,
	"latency_ms" integer NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 8) DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"brand" text NOT NULL,
	"order_id" text NOT NULL,
	"phone" text NOT NULL,
	"item" text NOT NULL,
	"qty" integer NOT NULL,
	"total_bdt" integer,
	"order_date" date,
	"status" text,
	"payment" text NOT NULL,
	"data_issues" jsonb NOT NULL,
	"delivery_address" text,
	"cancelled_by_agent" boolean DEFAULT false NOT NULL,
	"source_line" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_brand_order_id_pk" PRIMARY KEY("brand","order_id"),
	CONSTRAINT "orders_total_positive" CHECK ("orders"."total_bdt" > 0),
	CONSTRAINT "orders_status" CHECK ("orders"."status" in ('placed','packed','shipped','delivered','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "policies" (
	"brand" text NOT NULL,
	"version" integer NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"rules" jsonb NOT NULL,
	"texts" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "policies_brand_version_pk" PRIMARY KEY("brand","version")
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand" text NOT NULL,
	"order_id" text NOT NULL,
	"phone" text NOT NULL,
	"amount_bdt" integer NOT NULL,
	"state" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"reasons" jsonb NOT NULL,
	"photo_required" boolean DEFAULT false NOT NULL,
	"photo_seen" boolean DEFAULT false NOT NULL,
	"event_id" text NOT NULL,
	"policy_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"first_sent_at" timestamp with time zone,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"retry_cleared" boolean DEFAULT false NOT NULL,
	"provider_refund_id" text,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_one_per_order" UNIQUE("brand","order_id"),
	CONSTRAINT "refunds_idempotency_key" UNIQUE("idempotency_key"),
	CONSTRAINT "refunds_amount_positive" CHECK ("refunds"."amount_bdt" > 0),
	CONSTRAINT "refunds_state_valid" CHECK ("refunds"."state" in ('pending_approval','approved','sending','unknown','succeeded','rejected','needs_attention')),
	CONSTRAINT "refunds_large_need_person" CHECK ("refunds"."amount_bdt" <= 2000 or "refunds"."state" = 'pending_approval' or coalesce("refunds"."decided_by", '') like 'user:%')
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	"brands" jsonb NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username")
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_brand_brands_id_fk" FOREIGN KEY ("brand") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handovers" ADD CONSTRAINT "handovers_brand_brands_id_fk" FOREIGN KEY ("brand") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_brand_phone_conversations_brand_phone_fk" FOREIGN KEY ("brand","phone") REFERENCES "public"."conversations"("brand","phone") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_brand_brands_id_fk" FOREIGN KEY ("brand") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_brand_brands_id_fk" FOREIGN KEY ("brand") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_brand_order_id_orders_brand_order_id_fk" FOREIGN KEY ("brand","order_id") REFERENCES "public"."orders"("brand","order_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "decisions_event" ON "decisions" USING btree ("brand","event_id");--> statement-breakpoint
CREATE INDEX "decisions_order" ON "decisions" USING btree ("brand","order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "handovers_one_open" ON "handovers" USING btree ("brand","phone","reason",coalesce(order_id, '')) WHERE closed_at is null;--> statement-breakpoint
CREATE INDEX "messages_unfinished" ON "messages" USING btree ("brand","phone","seq") WHERE status = 'received';--> statement-breakpoint
CREATE INDEX "messages_customer" ON "messages" USING btree ("brand","phone","finished_at");--> statement-breakpoint
CREATE INDEX "model_calls_event" ON "model_calls" USING btree ("brand","event_id");--> statement-breakpoint
CREATE INDEX "orders_customer" ON "orders" USING btree ("brand","phone");--> statement-breakpoint
CREATE INDEX "refunds_state" ON "refunds" USING btree ("state","next_attempt_at");