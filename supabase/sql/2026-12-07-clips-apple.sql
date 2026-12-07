-- Mestario Clips: звук из Apple Music — 30-секундный отрывок песни с серверов Apple (как музыка в профиле).
-- Одна песня — один звук на всех: «Использовать звук» и счётчик клипов общие. Трафик Supabase отрывок не тратит.
alter table public.clip_sounds drop constraint if exists clip_sounds_kind_check;
alter table public.clip_sounds add constraint clip_sounds_kind_check check (kind in ('clip', 'file', 'apple'));
alter table public.clip_sounds add column if not exists apple_id bigint;
alter table public.clip_sounds add column if not exists artist text;
alter table public.clip_sounds add column if not exists artwork text;
alter table public.clip_sounds add column if not exists track_url text;
create unique index if not exists clip_sounds_apple_idx on public.clip_sounds (apple_id) where kind = 'apple';

create or replace function private.sound_ok(s public.clip_sounds) returns boolean language sql stable security definer set search_path = '' as $$
  select s.deleted_at is null and (s.kind in ('file', 'apple') or exists (
    select 1 from public.clips c join public.profiles p on p.id = c.user_id
    where c.id = s.clip_id and c.deleted_at is null and c.hidden_at is null and c.visibility = 'all' and p.banned_at is null and p.deleted_at is null));
$$;
create or replace function private.sound_json(s public.clip_sounds) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when s.id is null then null else jsonb_build_object('id', s.id, 'title', s.title, 'kind', s.kind, 'clip_id', s.clip_id,
    'path', case when s.kind in ('file', 'apple') then s.path else (select path from public.clips where id = s.clip_id) end,
    'dur', s.duration, 'uses', s.uses, 'ok', private.sound_ok(s), 'mine', s.user_id = (select auth.uid()),
    'artist', s.artist, 'artwork', s.artwork, 'track_url', s.track_url,
    'user', (select jsonb_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path) from public.profiles p where p.id = s.user_id)) end;
$$;

-- выбрать песню из Apple Music: находим её звук или создаём (адреса — только серверов Apple)
create or replace function public.sound_apple(p_track bigint, p_title text, p_artist text, p_preview text, p_artwork text, p_url text, p_dur real default 30)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); s public.clip_sounds;
begin
  if me is null or private.is_banned() then raise exception 'not allowed'; end if;
  if p_track is null or p_track <= 0 then raise exception 'bad track'; end if;
  if char_length(coalesce(p_preview, '')) > 700 or coalesce(p_preview, '') !~ '^https://[a-z0-9.-]+\.(apple|mzstatic)\.com/[^\s"<>]+$' then raise exception 'bad preview'; end if;
  if char_length(p_artwork) > 700 or p_artwork !~ '^https://[a-z0-9.-]+\.(apple|mzstatic)\.com/[^\s"<>]+$' then p_artwork := null; end if;
  if char_length(p_url) > 700 or p_url !~ '^https://(music|itunes)\.apple\.com/[^\s"<>]+$' then p_url := null; end if;
  select * into s from public.clip_sounds where kind = 'apple' and apple_id = p_track;
  if found then
    update public.clip_sounds set path = p_preview, artwork = coalesce(p_artwork, artwork), track_url = coalesce(p_url, track_url), deleted_at = null
    where id = s.id returning * into s;
    return private.sound_json(s);
  end if;
  if (select count(*) from public.clip_sounds where user_id = me and created_at > now() - interval '1 hour') >= 60 then raise exception 'limit'; end if;
  insert into public.clip_sounds (user_id, title, kind, path, artist, artwork, track_url, apple_id, duration)
  values (me, coalesce(nullif(left(btrim(coalesce(p_title, '')), 80), ''), 'Песня'), 'apple', p_preview, left(btrim(coalesce(p_artist, '')), 120), p_artwork, p_url, p_track,
          least(greatest(coalesce(p_dur, 30), 0), 120))
  returning * into s;
  return private.sound_json(s);
end $$;
revoke all on function public.sound_apple(bigint, text, text, text, text, text, real) from public, anon;
grant execute on function public.sound_apple(bigint, text, text, text, text, text, real) to authenticated;

-- название песни Apple Music не меняется (это не свой звук)
create or replace function public.sound_rename(p_id bigint, p_title text) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare s public.clip_sounds; t text := left(btrim(coalesce(p_title, '')), 80);
begin
  if char_length(t) < 1 then raise exception 'bad title'; end if;
  update public.clip_sounds set title = t where id = p_id and user_id = (select auth.uid()) and deleted_at is null and kind <> 'apple' returning * into s;
  if not found then raise exception 'not allowed'; end if;
  return private.sound_json(s);
end $$;

-- выбор звука: песни Apple Music показываем, если ими уже пользовались (или по поиску)
create or replace function public.sounds_list(p_q text default '', p_mine boolean default false, p_limit int default 30) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); q text := btrim(coalesce(p_q, '')); n int := least(greatest(coalesce(p_limit, 30), 1), 60); out jsonb;
begin
  if me is null then raise exception 'auth'; end if;
  select coalesce(jsonb_agg(private.sound_json(s) order by k.r desc, k.id desc), '[]') into out from (
    select x.id, (x.uses * 10 + case when x.user_id = me then 5 else 0 end)::real as r from public.clip_sounds x
    where x.deleted_at is null and private.sound_ok(x)
      and (not coalesce(p_mine, false) or (x.user_id = me and x.kind <> 'apple'))
      and (q = '' or x.title ilike '%' || replace(replace(replace(left(q, 80), '\', '\\'), '%', '\%'), '_', '\_') || '%'
                  or coalesce(x.artist, '') ilike '%' || replace(replace(replace(left(q, 80), '\', '\\'), '%', '\%'), '_', '\_') || '%')
      and (x.kind = 'file' or x.uses > 0 or (x.kind = 'clip' and x.title <> 'Оригинальный звук') or (x.user_id = me and x.kind <> 'apple') or p_mine or q <> '')
    order by 2 desc, x.id desc limit n) k join public.clip_sounds s on s.id = k.id;
  return out;
end $$;
