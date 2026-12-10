-- Hotel listing facts, photos, and desk keys for stays a hotel adds.
-- Service role only. Safe to re-run. A Vercel deploy does not apply this file.

create table if not exists public.stay_facts (
  package_id text primary key,
  name text not null,
  category text not null default 'Hotel',
  legal_name text not null default '',
  desk_email text not null default '',
  phone_e164 text not null default '',
  addr1 text not null default '',
  city text not null default '',
  province text not null default 'Odisha',
  postal_code text not null default '',
  country char(2) not null default 'IN',
  latitude double precision,
  longitude double precision,
  timezone text not null default 'Asia/Kolkata',
  currency char(3) not null default 'INR',
  price_per_night int,
  tariff_before_tax int,
  gstin text not null default '',
  form_iii boolean not null default false,
  includes jsonb not null default '[]'::jsonb,
  rooms jsonb not null default '[]'::jsonb,
  policies jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('catalog', 'draft', 'published')),
  parent_package_id text,
  updated_at timestamptz not null default now()
);

create table if not exists public.stay_photos (
  id bigint generated always as identity primary key,
  package_id text not null references public.stay_facts (package_id) on delete cascade,
  room_id text,
  tag text not null,
  path text not null,
  display_path text not null,
  width int not null,
  height int not null,
  bytes int not null,
  sha256 text not null,
  created_at timestamptz not null default now(),
  unique (package_id, sha256)
);

create table if not exists public.desk_keys (
  package_id text primary key references public.stay_facts (package_id) on delete cascade,
  token_hash text not null unique
);

alter table public.stay_facts enable row level security;
alter table public.stay_photos enable row level security;
alter table public.desk_keys enable row level security;

create or replace function public.tw_save_stay_facts(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := p_payload->>'package_id';
  v_rooms jsonb := coalesce(p_payload->'rooms', '[]'::jsonb);
  v_old jsonb;
  v_removed text;
  v_booked int;
begin
  if v_id is null or length(v_id) < 2 or length(v_id) > 80 then
    raise exception 'invalid_listing';
  end if;
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden';
  end if;
  select rooms into v_old from public.stay_facts where package_id = v_id;
  if v_old is not null then
    for v_removed in
      select elem->>'id'
      from jsonb_array_elements(v_old) elem
      where coalesce(elem->>'id', '') <> ''
        and not exists (
          select 1 from jsonb_array_elements(v_rooms) nxt
          where nxt->>'id' = elem->>'id'
        )
    loop
      select count(*) into v_booked
      from public.bookings b
      where b.package_id = v_id
        and coalesce(b.swaps->>'roomId', '') = v_removed
        and b.status in ('paid', 'held', 'confirmed', 'desk_confirmed', 'checked_in')
        and (b.check_in + b.nights) > (timezone('Asia/Kolkata', now()))::date;
      if v_booked > 0 then
        raise exception 'room_booked:%', v_removed;
      end if;
    end loop;
  end if;

  insert into public.stay_facts (
    package_id, name, category, legal_name, desk_email, phone_e164,
    addr1, city, province, postal_code, country,
    latitude, longitude, timezone, currency,
    price_per_night, tariff_before_tax, gstin, form_iii,
    includes, rooms, policies, status, parent_package_id, updated_at
  ) values (
    v_id,
    coalesce(p_payload->>'name', ''),
    coalesce(p_payload->>'category', 'Hotel'),
    coalesce(p_payload->>'legal_name', ''),
    coalesce(p_payload->>'desk_email', ''),
    coalesce(p_payload->>'phone_e164', ''),
    coalesce(p_payload->>'addr1', ''),
    coalesce(p_payload->>'city', ''),
    coalesce(p_payload->>'province', 'Odisha'),
    coalesce(p_payload->>'postal_code', ''),
    coalesce(p_payload->>'country', 'IN'),
    nullif(p_payload->>'latitude', '')::double precision,
    nullif(p_payload->>'longitude', '')::double precision,
    'Asia/Kolkata',
    'INR',
    nullif(p_payload->>'price_per_night', '')::int,
    nullif(p_payload->>'tariff_before_tax', '')::int,
    coalesce(p_payload->>'gstin', ''),
    coalesce((p_payload->>'form_iii')::boolean, false),
    coalesce(p_payload->'includes', '[]'::jsonb),
    v_rooms,
    coalesce(p_payload->'policies', '{}'::jsonb),
    coalesce(p_payload->>'status', 'draft'),
    nullif(p_payload->>'parent_package_id', ''),
    now()
  )
  on conflict (package_id) do update set
    name = excluded.name,
    category = excluded.category,
    legal_name = excluded.legal_name,
    desk_email = excluded.desk_email,
    phone_e164 = excluded.phone_e164,
    addr1 = excluded.addr1,
    city = excluded.city,
    province = excluded.province,
    postal_code = excluded.postal_code,
    country = excluded.country,
    latitude = coalesce(excluded.latitude, public.stay_facts.latitude),
    longitude = coalesce(excluded.longitude, public.stay_facts.longitude),
    price_per_night = excluded.price_per_night,
    tariff_before_tax = excluded.tariff_before_tax,
    gstin = excluded.gstin,
    form_iii = excluded.form_iii,
    includes = excluded.includes,
    rooms = excluded.rooms,
    policies = excluded.policies,
    status = excluded.status,
    parent_package_id = coalesce(public.stay_facts.parent_package_id, excluded.parent_package_id),
    updated_at = now();

  return jsonb_build_object('ok', true, 'package_id', v_id);
end;
$$;

create or replace function public.tw_save_stay_facts(p_gate text, p_payload jsonb)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.tw_save_stay_facts(p_payload);
$$;

create or replace function public.tw_set_stay_status(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := p_payload->>'package_id';
  v_status text := p_payload->>'status';
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden';
  end if;
  if v_status not in ('catalog', 'draft', 'published') then
    raise exception 'invalid_status';
  end if;
  update public.stay_facts set status = v_status, updated_at = now() where package_id = v_id;
  return jsonb_build_object('ok', true, 'package_id', v_id, 'status', v_status);
end;
$$;

create or replace function public.tw_set_stay_status(p_gate text, p_payload jsonb)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.tw_set_stay_status(p_payload);
$$;

create or replace function public.tw_save_stay_photo(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := p_payload->>'package_id';
  v_hash text := p_payload->>'sha256';
  v_existing text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden';
  end if;
  select path into v_existing from public.stay_photos where package_id = v_id and sha256 = v_hash;
  if v_existing is not null then
    return jsonb_build_object('ok', true, 'duplicate', true, 'path', v_existing);
  end if;
  insert into public.stay_photos (package_id, room_id, tag, path, display_path, width, height, bytes, sha256)
  values (
    v_id,
    nullif(p_payload->>'room_id', ''),
    coalesce(p_payload->>'tag', 'Exterior'),
    p_payload->>'path',
    coalesce(p_payload->>'display_path', p_payload->>'path'),
    (p_payload->>'width')::int,
    (p_payload->>'height')::int,
    (p_payload->>'bytes')::int,
    v_hash
  );
  return jsonb_build_object('ok', true, 'duplicate', false, 'path', p_payload->>'path');
end;
$$;

create or replace function public.tw_save_stay_photo(p_gate text, p_payload jsonb)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.tw_save_stay_photo(p_payload);
$$;

create or replace function public.tw_list_stay_facts(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := nullif(p_payload->>'package_id', '');
  v_public boolean := coalesce((p_payload->>'public')::boolean, false);
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'packageId', f.package_id,
      'name', f.name,
      'category', f.category,
      'legalName', f.legal_name,
      'deskEmail', f.desk_email,
      'phoneE164', f.phone_e164,
      'addr1', f.addr1,
      'city', f.city,
      'province', f.province,
      'postalCode', f.postal_code,
      'country', f.country,
      'latitude', f.latitude,
      'longitude', f.longitude,
      'timezone', f.timezone,
      'currency', f.currency,
      'pricePerNight', f.price_per_night,
      'tariffBeforeTax', f.tariff_before_tax,
      'gstin', f.gstin,
      'formIii', f.form_iii,
      'includes', f.includes,
      'rooms', f.rooms,
      'policies', f.policies,
      'status', f.status,
      'parentPackageId', f.parent_package_id,
      'photos', coalesce((
        select jsonb_agg(jsonb_build_object(
          'path', p.path,
          'displayPath', p.display_path,
          'roomId', p.room_id,
          'tag', p.tag,
          'width', p.width,
          'height', p.height,
          'sha256', p.sha256
        ) order by p.id)
        from public.stay_photos p
        where p.package_id = f.package_id
      ), '[]'::jsonb)
    ))
    from public.stay_facts f
    where (v_id is null or f.package_id = v_id)
      and (not v_public or f.status in ('catalog', 'published'))
  ), '[]'::jsonb);
end;
$$;

create or replace function public.tw_list_stay_facts(p_gate text, p_payload jsonb)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.tw_list_stay_facts(p_payload);
$$;

create or replace function public.tw_desk_packages(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hash text := p_payload->>'token_hash';
  v_parents jsonb := coalesce(p_payload->'parents', '[]'::jsonb);
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden';
  end if;
  return coalesce((
    select jsonb_agg(distinct id)
    from (
      select package_id as id from public.desk_keys where token_hash = v_hash
      union
      select package_id from public.stay_facts
      where parent_package_id in (select jsonb_array_elements_text(v_parents))
      union
      select f.package_id from public.stay_facts f
      join public.desk_keys k on k.package_id = f.parent_package_id
      where k.token_hash = v_hash
    ) rows
  ), '[]'::jsonb);
end;
$$;

create or replace function public.tw_desk_packages(p_gate text, p_payload jsonb)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.tw_desk_packages(p_payload);
$$;

create or replace function public.tw_save_desk_key(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden';
  end if;
  insert into public.desk_keys (package_id, token_hash)
  values (p_payload->>'package_id', p_payload->>'token_hash')
  on conflict (package_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.tw_save_desk_key(p_gate text, p_payload jsonb)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.tw_save_desk_key(p_payload);
$$;

revoke all on function public.tw_save_stay_facts(jsonb) from public, anon, authenticated;
revoke all on function public.tw_save_stay_facts(text, jsonb) from public, anon, authenticated;
revoke all on function public.tw_set_stay_status(jsonb) from public, anon, authenticated;
revoke all on function public.tw_set_stay_status(text, jsonb) from public, anon, authenticated;
revoke all on function public.tw_save_stay_photo(jsonb) from public, anon, authenticated;
revoke all on function public.tw_save_stay_photo(text, jsonb) from public, anon, authenticated;
revoke all on function public.tw_list_stay_facts(jsonb) from public, anon, authenticated;
revoke all on function public.tw_list_stay_facts(text, jsonb) from public, anon, authenticated;
revoke all on function public.tw_desk_packages(jsonb) from public, anon, authenticated;
revoke all on function public.tw_desk_packages(text, jsonb) from public, anon, authenticated;
revoke all on function public.tw_save_desk_key(jsonb) from public, anon, authenticated;
revoke all on function public.tw_save_desk_key(text, jsonb) from public, anon, authenticated;

grant execute on function public.tw_save_stay_facts(text, jsonb) to service_role;
grant execute on function public.tw_set_stay_status(text, jsonb) to service_role;
grant execute on function public.tw_save_stay_photo(text, jsonb) to service_role;
grant execute on function public.tw_list_stay_facts(text, jsonb) to service_role;
grant execute on function public.tw_desk_packages(text, jsonb) to service_role;
grant execute on function public.tw_save_desk_key(text, jsonb) to service_role;

notify pgrst, 'reload schema';
