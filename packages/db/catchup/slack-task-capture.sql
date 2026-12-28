begin;

create table if not exists public.slack_channel_project (
  id text primary key not null,
  organization_id text not null,
  integration_id text not null,
  channel_id text not null,
  channel_name text not null,
  project_id text not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.slack_task_capture (
  id text primary key not null,
  organization_id text not null,
  integration_id text not null,
  slack_team_id text not null,
  channel_id text not null,
  channel_name text not null,
  message_ts text not null,
  thread_ts text not null,
  trigger_id text not null,
  requester_slack_user_id text not null,
  requester_user_id text,
  selected_text text default '' not null,
  title text default '' not null,
  mentions jsonb default '[]'::jsonb not null,
  transcript text default '' not null,
  team_id text,
  status text default 'pending' not null,
  issue_id text,
  reply_status text default 'pending' not null,
  reply_text text default '' not null,
  reply_blocks jsonb default '[]'::jsonb not null,
  error text,
  claim_token text,
  claimed_at timestamp with time zone default now() not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'slack_channel_project_organization_id_organization_id_fk'
      and conrelid = 'public.slack_channel_project'::regclass
  ) then
    alter table public.slack_channel_project
      add constraint slack_channel_project_organization_id_organization_id_fk
      foreign key (organization_id) references public.organization(id) on delete cascade;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'slack_channel_project_integration_id_integration_id_fk'
      and conrelid = 'public.slack_channel_project'::regclass
  ) then
    alter table public.slack_channel_project
      add constraint slack_channel_project_integration_id_integration_id_fk
      foreign key (integration_id) references public.integration(id) on delete cascade;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'slack_channel_project_project_id_project_id_fk'
      and conrelid = 'public.slack_channel_project'::regclass
  ) then
    alter table public.slack_channel_project
      add constraint slack_channel_project_project_id_project_id_fk
      foreign key (project_id) references public.project(id) on delete cascade;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'slack_task_capture_organization_id_organization_id_fk'
      and conrelid = 'public.slack_task_capture'::regclass
  ) then
    alter table public.slack_task_capture
      add constraint slack_task_capture_organization_id_organization_id_fk
      foreign key (organization_id) references public.organization(id) on delete cascade;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'slack_task_capture_integration_id_integration_id_fk'
      and conrelid = 'public.slack_task_capture'::regclass
  ) then
    alter table public.slack_task_capture
      add constraint slack_task_capture_integration_id_integration_id_fk
      foreign key (integration_id) references public.integration(id) on delete cascade;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'slack_task_capture_requester_user_id_user_id_fk'
      and conrelid = 'public.slack_task_capture'::regclass
  ) then
    alter table public.slack_task_capture
      add constraint slack_task_capture_requester_user_id_user_id_fk
      foreign key (requester_user_id) references public."user"(id) on delete set null;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'slack_task_capture_team_id_team_id_fk'
      and conrelid = 'public.slack_task_capture'::regclass
  ) then
    alter table public.slack_task_capture
      add constraint slack_task_capture_team_id_team_id_fk
      foreign key (team_id) references public.team(id) on delete set null;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'slack_task_capture_issue_id_issue_id_fk'
      and conrelid = 'public.slack_task_capture'::regclass
  ) then
    alter table public.slack_task_capture
      add constraint slack_task_capture_issue_id_issue_id_fk
      foreign key (issue_id) references public.issue(id) on delete set null;
  end if;
end $$;

create unique index if not exists slack_channel_project_integration_channel_unique
  on public.slack_channel_project using btree (integration_id, channel_id);
create index if not exists slack_channel_project_org_idx
  on public.slack_channel_project using btree (organization_id);
create unique index if not exists slack_task_capture_trigger_unique
  on public.slack_task_capture using btree (trigger_id);
create index if not exists slack_task_capture_status_idx
  on public.slack_task_capture using btree (status, created_at);
create index if not exists slack_task_capture_reply_idx
  on public.slack_task_capture using btree (reply_status, created_at);

commit;
