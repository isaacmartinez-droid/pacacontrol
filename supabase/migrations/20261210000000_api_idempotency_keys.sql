-- Claves de idempotencia de la API en Go (backend/). Un reintento con la misma
-- clave devuelve la respuesta guardada en lugar de repetir la escritura.
-- Diseño: backend/spec/escrituras.md, sección "Idempotencia".
-- Aditiva: no modifica tablas existentes. La app actual (supabase-js) no la usa.
begin;

create table if not exists public.api_idempotency_keys (
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  key uuid not null,
  -- sha256 de método, ruta y bytes originales del cuerpo.
  request_hash bytea not null check (octet_length(request_hash) = 32),
  response_status smallint,
  response_body jsonb,
  created_at timestamptz not null default now(),
  primary key (owner_id, key)
);

-- Para la limpieza periódica de claves vencidas (30 días).
create index if not exists api_idempotency_keys_created_idx
  on public.api_idempotency_keys (created_at);

alter table public.api_idempotency_keys enable row level security;

drop policy if exists "Own idempotency keys" on public.api_idempotency_keys;
create policy "Own idempotency keys" on public.api_idempotency_keys
for all to authenticated
using (owner_id = (select auth.uid()) and public.current_account_is_active())
with check (owner_id = (select auth.uid()) and public.current_account_is_active());

revoke all on public.api_idempotency_keys from public, anon, authenticated;
-- delete: solo para reemplazar una clave propia ya vencida.
grant select, insert, update, delete on public.api_idempotency_keys to authenticated;

commit;
