CREATE TABLE "admin_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"action" text NOT NULL,
	"target_order_id" uuid,
	"previous_values" text,
	"new_values" text,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_fulfillments" (
	"order_id" uuid PRIMARY KEY NOT NULL,
	"carrier_name" text,
	"tracking_number" text,
	"tracking_url" text,
	"handed_over_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"shipping_note" text,
	"cod_collected_amount_vnd" integer,
	"cod_collected_at" timestamp with time zone,
	"cod_remitted_amount_vnd" integer,
	"actual_carrier_shipping_cost_vnd" integer,
	"verified_deductions_vnd" integer,
	"cod_remittance_reference" text,
	"cod_remitted_at" timestamp with time zone,
	"cod_reconciled_by_user_id" uuid,
	"cod_reconciliation_status" text DEFAULT 'pending' NOT NULL,
	"cancel_reason" text,
	"cancelled_by_user_id" uuid,
	"cancelled_at" timestamp with time zone,
	"refund_required" boolean DEFAULT false NOT NULL,
	"refund_amount_vnd" integer,
	"refund_reference" text,
	"refunded_at" timestamp with time zone,
	"refund_confirmed_by_user_id" uuid,
	"invoice_status" text DEFAULT 'not_recorded' NOT NULL,
	"invoice_number" text,
	"invoice_series" text,
	"invoice_issue_date" text,
	"invoice_provider_ref" text,
	"invoice_amount_vnd" integer,
	"invoice_adjustment_ref" text,
	"invoice_note" text,
	"bank_name" text,
	"bank_account_number" text,
	"bank_account_holder" text,
	"transfer_reference" text,
	"vietqr_payload" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"payment_method" "payment_method" NOT NULL,
	"expected_amount_vnd" integer NOT NULL,
	"actual_received_vnd" integer NOT NULL,
	"payment_reference" text,
	"confirmed_by_user_id" uuid NOT NULL,
	"confirmed_at" timestamp with time zone NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_confirmations_expected_nonnegative" CHECK ("payment_confirmations"."expected_amount_vnd" >= 0),
	CONSTRAINT "payment_confirmations_actual_nonnegative" CHECK ("payment_confirmations"."actual_received_vnd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "role" text DEFAULT 'customer' NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_audit_logs" ADD CONSTRAINT "admin_audit_logs_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "admin_audit_logs" ADD CONSTRAINT "admin_audit_logs_target_order_id_orders_id_fk" FOREIGN KEY ("target_order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD CONSTRAINT "order_fulfillments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD CONSTRAINT "order_fulfillments_cod_reconciled_by_user_id_user_id_fk" FOREIGN KEY ("cod_reconciled_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD CONSTRAINT "order_fulfillments_cancelled_by_user_id_user_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "order_fulfillments" ADD CONSTRAINT "order_fulfillments_refund_confirmed_by_user_id_user_id_fk" FOREIGN KEY ("refund_confirmed_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "payment_confirmations" ADD CONSTRAINT "payment_confirmations_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "payment_confirmations" ADD CONSTRAINT "payment_confirmations_confirmed_by_user_id_user_id_fk" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX "admin_audit_logs_order_created_idx" ON "admin_audit_logs" USING btree ("target_order_id","created_at");--> statement-breakpoint
CREATE INDEX "admin_audit_logs_created_at_idx" ON "admin_audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "order_fulfillments_cod_status_idx" ON "order_fulfillments" USING btree ("cod_reconciliation_status");--> statement-breakpoint
CREATE INDEX "order_fulfillments_invoice_status_idx" ON "order_fulfillments" USING btree ("invoice_status");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_confirmations_order_id_unique" ON "payment_confirmations" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_confirmations_reference_unique" ON "payment_confirmations" USING btree ("payment_reference") WHERE "payment_confirmations"."payment_reference" IS NOT NULL;