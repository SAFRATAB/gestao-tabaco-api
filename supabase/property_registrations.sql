-- Aplique depois de management_panel.sql e antes de publicar a API.
begin;
create table if not exists public.safratab_property_registrations (
  id uuid primary key default gen_random_uuid(),
  credential_hash text not null unique check (credential_hash ~ '^[a-f0-9]{64}$'),
  revision bigint not null check (revision > 0),
  property jsonb not null check (jsonb_typeof(property) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists safratab_property_registrations_updated
  on public.safratab_property_registrations (updated_at desc, id);
alter table public.safratab_property_registrations enable row level security;
revoke all on public.safratab_property_registrations from public, anon, authenticated;
grant select, insert, update on public.safratab_property_registrations to service_role;

create or replace function public.safratab_save_property_registration(
  p_credential_hash text, p_revision bigint, p_property jsonb
) returns void language sql set search_path = '' as $$
  insert into public.safratab_property_registrations as existing (credential_hash, revision, property)
  values (p_credential_hash, p_revision, p_property)
  on conflict (credential_hash) do update
    set revision = excluded.revision, property = excluded.property, updated_at = now()
    where excluded.revision > existing.revision;
$$;
revoke all on function public.safratab_save_property_registration(text, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.safratab_save_property_registration(text, bigint, jsonb) to service_role;

alter table public.safratab_management_audit
  drop constraint if exists safratab_management_audit_action_check;
alter table public.safratab_management_audit
  add constraint safratab_management_audit_action_check
  check (action in ('list', 'report', 'list_properties'));
commit;
