CREATE TYPE "public"."session_authorization_source" AS ENUM('PIX', 'TEST_NO_PAYMENT');--> statement-breakpoint
CREATE TYPE "public"."csms_inbox_status" AS ENUM('PENDING', 'PROCESSED', 'IGNORED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."charging_session_state" AS ENUM('AWAITING_PAYMENT', 'AUTHORIZED', 'STARTING', 'CHARGING', 'STOPPING', 'SETTLING', 'COMPLETED', 'START_FAILED', 'CANCELLED', 'PAYMENT_EXPIRED', 'DISPUTED');--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"data" jsonb
);
--> statement-breakpoint
CREATE TABLE "charging_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"station_id" uuid NOT NULL,
	"connector_id" integer NOT NULL,
	"state" charging_session_state NOT NULL,
	"authorization_source" "session_authorization_source" NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_fingerprint" text NOT NULL,
	"id_tag" text NOT NULL,
	"id_tag_blocked_at" timestamp with time zone,
	"csms_transaction_id" text,
	"start_requested_at" timestamp with time zone,
	"start_deadline_at" timestamp with time zone,
	"start_failure_reason" text,
	"stop_requested_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"meter_start_wh" bigint,
	"meter_stop_wh" bigint,
	"last_meter_wh" bigint,
	"last_meter_at" timestamp with time zone,
	"energy_wh" bigint,
	"stop_reason" text,
	"late_start" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "charging_sessions_idempotencyKey_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "charging_sessions_idTag_unique" UNIQUE("id_tag")
);
--> statement-breakpoint
CREATE TABLE "charging_stations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ocpp_identity" text NOT NULL,
	"protocol" text NOT NULL,
	"csms_subscription_id" integer,
	"subscription_checked_at" timestamp with time zone,
	"online" boolean DEFAULT false NOT NULL,
	"connection_changed_at" timestamp with time zone,
	"last_message_at" timestamp with time zone,
	"last_boot_at" timestamp with time zone,
	"vendor" text,
	"model" text,
	"serial_number" text,
	"firmware_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "charging_stations_ocppIdentity_unique" UNIQUE("ocpp_identity")
);
--> statement-breakpoint
CREATE TABLE "connectors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"station_id" uuid NOT NULL,
	"connector_id" integer NOT NULL,
	"status" text,
	"error_code" text,
	"status_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "csms_inbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"dedup_key" text NOT NULL,
	"station_identity" text NOT NULL,
	"event" text NOT NULL,
	"origin" text,
	"message_id" text,
	"frame_type" smallint,
	"action" text,
	"payload" jsonb,
	"raw" jsonb NOT NULL,
	"csms_timestamp" timestamp with time zone,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "csms_inbox_status" DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"processed_at" timestamp with time zone,
	CONSTRAINT "csms_inbox_dedupKey_unique" UNIQUE("dedup_key")
);
--> statement-breakpoint
CREATE TABLE "meter_readings" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"measured_at" timestamp with time zone NOT NULL,
	"measurand" text NOT NULL,
	"phase" text,
	"unit" text,
	"context" text,
	"value" text NOT NULL,
	"inbox_event_id" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session_transitions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"from_state" charging_session_state,
	"to_state" charging_session_state NOT NULL,
	"reason" text,
	"source" text NOT NULL,
	"inbox_event_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "charging_sessions" ADD CONSTRAINT "charging_sessions_station_id_charging_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."charging_stations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connectors" ADD CONSTRAINT "connectors_station_id_charging_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."charging_stations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meter_readings" ADD CONSTRAINT "meter_readings_session_id_charging_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."charging_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_transitions" ADD CONSTRAINT "session_transitions_session_id_charging_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."charging_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "charging_sessions_active_connector_uq" ON "charging_sessions" USING btree ("station_id","connector_id") WHERE "charging_sessions"."state" in ('AUTHORIZED', 'STARTING', 'CHARGING', 'STOPPING');--> statement-breakpoint
CREATE UNIQUE INDEX "charging_sessions_csms_tx_uq" ON "charging_sessions" USING btree ("station_id","csms_transaction_id");--> statement-breakpoint
CREATE INDEX "charging_sessions_state_idx" ON "charging_sessions" USING btree ("state");--> statement-breakpoint
CREATE UNIQUE INDEX "connectors_station_connector_uq" ON "connectors" USING btree ("station_id","connector_id");--> statement-breakpoint
CREATE INDEX "csms_inbox_pending_idx" ON "csms_inbox" USING btree ("next_attempt_at") WHERE "csms_inbox"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "csms_inbox_pair_idx" ON "csms_inbox" USING btree ("station_identity","message_id");--> statement-breakpoint
CREATE INDEX "meter_readings_session_idx" ON "meter_readings" USING btree ("session_id","measured_at");--> statement-breakpoint
CREATE INDEX "session_transitions_session_idx" ON "session_transitions" USING btree ("session_id");