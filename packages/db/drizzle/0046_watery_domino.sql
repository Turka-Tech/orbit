CREATE TABLE "slack_channel_project" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"integration_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"channel_name" text NOT NULL,
	"project_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "slack_task_capture" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"integration_id" text NOT NULL,
	"slack_team_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"channel_name" text NOT NULL,
	"message_ts" text NOT NULL,
	"thread_ts" text NOT NULL,
	"trigger_id" text NOT NULL,
	"requester_slack_user_id" text NOT NULL,
	"requester_user_id" text,
	"selected_text" text DEFAULT '' NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"mentions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"transcript" text DEFAULT '' NOT NULL,
	"team_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"issue_id" text,
	"reply_status" text DEFAULT 'pending' NOT NULL,
	"reply_text" text DEFAULT '' NOT NULL,
	"reply_blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"claim_token" text,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "slack_channel_project" ADD CONSTRAINT "slack_channel_project_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slack_channel_project" ADD CONSTRAINT "slack_channel_project_integration_id_integration_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integration"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slack_channel_project" ADD CONSTRAINT "slack_channel_project_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slack_task_capture" ADD CONSTRAINT "slack_task_capture_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slack_task_capture" ADD CONSTRAINT "slack_task_capture_integration_id_integration_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integration"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slack_task_capture" ADD CONSTRAINT "slack_task_capture_requester_user_id_user_id_fk" FOREIGN KEY ("requester_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slack_task_capture" ADD CONSTRAINT "slack_task_capture_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slack_task_capture" ADD CONSTRAINT "slack_task_capture_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "slack_channel_project_integration_channel_unique" ON "slack_channel_project" USING btree ("integration_id","channel_id");--> statement-breakpoint
CREATE INDEX "slack_channel_project_org_idx" ON "slack_channel_project" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "slack_task_capture_trigger_unique" ON "slack_task_capture" USING btree ("trigger_id");--> statement-breakpoint
CREATE INDEX "slack_task_capture_status_idx" ON "slack_task_capture" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "slack_task_capture_reply_idx" ON "slack_task_capture" USING btree ("reply_status","created_at");