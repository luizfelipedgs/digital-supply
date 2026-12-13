-- ============================================================
-- Digital Supply (DGS) — Automação ManyChat / Notifiquei 24h (Exclusivo ADM)
-- Executado no projeto Supabase oipbnfcahgmqiwpqhnvt
-- ============================================================

create table if not exists public.adm_manychat_accounts (
  local_account_id integer not null,
  name text default '',
  username text default '',
  meta_account_id text primary key,
  meta_page_id text default '',
  page_access_token text not null,
  is_direct_instagram boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.adm_manychat_flows (
  local_flow_id integer primary key,
  name text not null,
  account_id integer,
  meta_account_id text not null,
  is_active boolean not null default true,
  trigger_type text not null default 'comment_keyword',
  target_media_id text not null default 'ALL',
  keywords text default '',
  match_mode text not null default 'contains',
  nodes_json jsonb not null default '[]'::jsonb,
  edges_json jsonb not null default '[]'::jsonb,
  trigger_count integer not null default 0,
  last_triggered_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_adm_mc_flows_acc_active
  on public.adm_manychat_flows (meta_account_id, is_active);

create table if not exists public.adm_manychat_executions (
  id bigserial primary key,
  local_flow_id integer,
  meta_account_id text default '',
  event_type text default 'comment',
  external_event_id text default '',
  media_id text default '',
  ig_user_id text default '',
  ig_username text default '',
  input_text text default '',
  status text default 'success',
  actions_json jsonb not null default '[]'::jsonb,
  error_message text default '',
  created_at timestamptz not null default now()
);

create unique index if not exists uq_adm_mc_exec_flow_event
  on public.adm_manychat_executions (local_flow_id, external_event_id)
  where external_event_id <> '';

create index if not exists idx_adm_mc_exec_created
  on public.adm_manychat_executions (created_at desc);

create table if not exists public.adm_manychat_sessions (
  id bigserial primary key,
  meta_account_id text not null,
  ig_user_id text not null,
  ig_username text default '',
  local_flow_id integer not null,
  current_node_id text not null,
  context_json jsonb not null default '{}'::jsonb,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now(),
  unique (meta_account_id, ig_user_id)
);

alter table public.adm_manychat_accounts enable row level security;
alter table public.adm_manychat_flows enable row level security;
alter table public.adm_manychat_executions enable row level security;
alter table public.adm_manychat_sessions enable row level security;

create policy "ADM full access adm_manychat_accounts"
  on public.adm_manychat_accounts for all
  to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_admin = true))
  with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_admin = true));

create policy "ADM full access adm_manychat_flows"
  on public.adm_manychat_flows for all
  to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_admin = true))
  with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_admin = true));

create policy "ADM full access adm_manychat_executions"
  on public.adm_manychat_executions for all
  to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_admin = true))
  with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_admin = true));

create policy "ADM full access adm_manychat_sessions"
  on public.adm_manychat_sessions for all
  to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_admin = true))
  with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_admin = true));
