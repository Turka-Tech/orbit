CREATE TABLE "notification_push_subscription" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"expiration_time" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notification_delivery" DROP CONSTRAINT "notification_delivery_owner_shape_check";--> statement-breakpoint
DROP INDEX "notification_delivery_unique";--> statement-breakpoint
ALTER TABLE "notification_push_subscription" ADD CONSTRAINT "notification_push_subscription_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_push_subscription_endpoint_unique" ON "notification_push_subscription" USING btree ("endpoint");--> statement-breakpoint
CREATE INDEX "notification_push_subscription_user_idx" ON "notification_push_subscription" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notification_delivery_unique" ON "notification_delivery" USING btree ("notification_id","user_id","channel","destination_id");--> statement-breakpoint
ALTER TABLE "notification_delivery" ADD CONSTRAINT "notification_delivery_owner_shape_check" CHECK ((
        (
          "notification_delivery"."deduplicated_into_delivery_id" is not null
          and "notification_delivery"."organization_id" is not null
        )
        or
        (
          "notification_delivery"."deduplicated_into_delivery_id" is null
          and (
            (
              "notification_delivery"."source_event_id" is null
              and "notification_delivery"."notification_id" is not null
              and "notification_delivery"."user_id" is not null
            )
            or
            (
              "notification_delivery"."source_event_id" is not null
              and "notification_delivery"."organization_id" is not null
              and "notification_delivery"."destination_kind" is not null
              and "notification_delivery"."destination_id" is not null
              and (
                (
                  "notification_delivery"."destination_kind" = 'user'
                  and "notification_delivery"."channel" = 'slack_dm'
                  and "notification_delivery"."notification_id" is not null
                  and "notification_delivery"."user_id" is not null
                  and ("notification_delivery"."integration_id" is not null or "notification_delivery"."status" = 'unavailable')
                )
                or
                (
                  "notification_delivery"."destination_kind" = 'user'
                  and "notification_delivery"."channel" = 'email'
                  and "notification_delivery"."notification_id" is not null
                  and "notification_delivery"."user_id" is not null
                )
                or
                (
                  "notification_delivery"."destination_kind" = 'push_subscription'
                  and "notification_delivery"."channel" = 'push'
                  and "notification_delivery"."notification_id" is not null
                  and "notification_delivery"."user_id" is not null
                )
                or
                (
                  "notification_delivery"."destination_kind" = 'shared_channel'
                  and "notification_delivery"."channel" = 'slack'
                  and "notification_delivery"."notification_id" is null
                  and "notification_delivery"."user_id" is null
                  and "notification_delivery"."integration_id" is not null
                  and "notification_delivery"."provider_payload" is not null
                )
              )
            )
          )
        )
      ));