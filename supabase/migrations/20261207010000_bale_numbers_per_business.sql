-- Numeración de compras por negocio: cada cuenta empieza en PAC-0001.
-- Antes bale_number venía de un contador global, y una cuenta nueva podía
-- empezar en PAC-0011. Las compras existentes conservan su código (pueden
-- estar anotados en la mercadería); las nuevas siguen desde el mayor número
-- que ya tenga ese negocio.
begin;

-- La unicidad pasa de global a por negocio.
do $migration$
declare v_constraint record;
begin
  for v_constraint in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.bales'::regclass and c.contype = 'u'
      and (
        c.conkey = array[(select attnum from pg_attribute where attrelid = 'public.bales'::regclass and attname = 'bale_number')]::int2[]
        or c.conkey = array[(select attnum from pg_attribute where attrelid = 'public.bales'::regclass and attname = 'code')]::int2[]
      )
  loop
    execute format('alter table public.bales drop constraint %I', v_constraint.conname);
  end loop;
end;
$migration$;

alter table public.bales
  add constraint bales_owner_bale_number_key unique (owner_id, bale_number);

create or replace function public.assign_business_bale_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Serializa las altas del mismo negocio para que dos compras simultáneas
  -- no reciban el mismo número.
  perform pg_advisory_xact_lock(hashtextextended('bale_number:' || new.owner_id::text, 0));
  select coalesce(max(b.bale_number), 0) + 1 into new.bale_number
  from public.bales b
  where b.owner_id = new.owner_id;
  return new;
end;
$$;

revoke execute on function public.assign_business_bale_number() from public, anon, authenticated;

drop trigger if exists bales_assign_business_number on public.bales;
create trigger bales_assign_business_number
before insert on public.bales
for each row execute procedure public.assign_business_bale_number();

notify pgrst, 'reload schema';
commit;
