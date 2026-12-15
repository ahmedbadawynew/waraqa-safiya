-- app_data: every row the app saves (Whacka-shaped: project_id, collection, owner_id, data)
create table if not exists app_data (
  id uuid primary key default gen_random_uuid(),
  project_id text not null,
  collection text not null,
  owner_id text,
  data jsonb default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  deleted_at timestamptz,
  expires_at timestamptz
);
create index if not exists app_data_scope_idx on app_data (project_id, collection, created_at desc);
create index if not exists app_data_owner_idx on app_data (project_id, collection, owner_id, created_at desc);
-- Realtime: the SDK listens for postgres changes on app_data, filtered by project_id.
alter table app_data replica identity full;
grant select on app_data to anon;
-- Storage bucket for scanned documents (public read).
insert into storage.buckets (id, name, public, file_size_limit)
values ('app-files', 'app-files', true, 26214400)
on conflict (id) do update set public = true, file_size_limit = 26214400;
