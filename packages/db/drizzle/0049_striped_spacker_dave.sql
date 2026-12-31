CREATE TABLE "mobile_auth_access_token" (
	"id" text PRIMARY KEY NOT NULL,
	"grant_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mobile_auth_grant" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"audience" text NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"scopes" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "mobile_auth_refresh_token" (
	"id" text PRIMARY KEY NOT NULL,
	"grant_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"rotated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "mobile_auth_transaction" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"code_challenge" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mobile_auth_access_token" ADD CONSTRAINT "mobile_auth_access_token_grant_id_mobile_auth_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."mobile_auth_grant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_auth_grant" ADD CONSTRAINT "mobile_auth_grant_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_auth_grant" ADD CONSTRAINT "mobile_auth_grant_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_auth_refresh_token" ADD CONSTRAINT "mobile_auth_refresh_token_grant_id_mobile_auth_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."mobile_auth_grant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mobile_auth_access_token_hash_unique" ON "mobile_auth_access_token" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "mobile_auth_access_token_grant_idx" ON "mobile_auth_access_token" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "mobile_auth_access_token_expiry_idx" ON "mobile_auth_access_token" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "mobile_auth_grant_user_idx" ON "mobile_auth_grant" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "mobile_auth_grant_session_idx" ON "mobile_auth_grant" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "mobile_auth_grant_active_idx" ON "mobile_auth_grant" USING btree ("id","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mobile_auth_refresh_token_hash_unique" ON "mobile_auth_refresh_token" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "mobile_auth_refresh_token_grant_idx" ON "mobile_auth_refresh_token" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "mobile_auth_refresh_token_expiry_idx" ON "mobile_auth_refresh_token" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "mobile_auth_transaction_email_idx" ON "mobile_auth_transaction" USING btree ("email");