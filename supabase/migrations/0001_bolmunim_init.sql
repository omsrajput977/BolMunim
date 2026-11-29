-- BolMunim cloud tables. Only the Next.js server talks to these tables, using
-- the service-role key (SUPABASE_SERVICE_ROLE_KEY). Row level security is on
-- and no policies are granted to anon/authenticated, so the public anon key
-- cannot read or write shop data even if it leaks.

-- Opt-in backup. One "vault" per shop device, identified by sha256(backup code);
-- the server never stores the code itself.
create table if not exists public.sync_events (
  vault_id    text        not null check (vault_id ~ '^[0-9a-f]{64}$'),
  id          text        not null,
  table_name  text        not null,
  op          text        not null check (op in ('put', 'delete')),
  payload     jsonb       not null,
  created_at  timestamptz not null,
  synced_at   timestamptz not null default now(),
  primary key (vault_id, id)
);
create index if not exists sync_events_vault_cursor_idx
  on public.sync_events (vault_id, synced_at, id);

-- Orders customers send from /order/[slug]?to=<inbox_id>. inbox_id is the
-- first 128 bits of sha256(owner inbox key); only the device holding that key
-- can read the orders, and the key itself is never stored.
create table if not exists public.public_orders (
  id          text        primary key,
  slug        text        not null check (slug ~ '^[a-z0-9-]{1,60}$'),
  inbox_id    text        not null check (inbox_id ~ '^[0-9a-f]{32}$'),
  payload     jsonb       not null,
  created_at  timestamptz not null default now()
);
create index if not exists public_orders_inbox_created_idx
  on public.public_orders (inbox_id, slug, created_at);

alter table public.sync_events   enable row level security;
alter table public.public_orders enable row level security;

revoke all on public.sync_events, public.public_orders from anon, authenticated;
