-- Mestario Clips: фото-клипы (до 20 фото, листаются вбок) и звуки с названием.
-- Звук — это оригинальный звук видео (берётся из самого клипа) или своя музыка файлом. У звука есть название,
-- его можно выбрать для нового клипа («Использовать звук»); автор звука может переименовать его.

create table if not exists public.clip_sounds (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  kind text not null check (kind in ('clip', 'file')),
  clip_id bigint references public.clips(id) on delete set null,
  path text,
  size bigint not null default 0,
  duration real not null default 0,
  uses int not null default 0,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists clip_sounds_uses_idx on public.clip_sounds (uses desc, id desc) where deleted_at is null;
create index if not exists clip_sounds_user_idx on public.clip_sounds (user_id, id desc);
alter table public.clip_sounds enable row level security;

alter table public.clips add column if not exists kind text not null default 'video';
alter table public.clips drop constraint if exists clips_kind_check;
alter table public.clips add constraint clips_kind_check check (kind in ('video', 'photos'));
alter table public.clips add column if not exists photos text[];
alter table public.clips add column if not exists sound_id bigint references public.clip_sounds(id) on delete set null;
create index if not exists clips_sound_idx on public.clips (sound_id, id desc) where deleted_at is null;

-- звук можно слушать и выбирать: свой файл — пока не удалён; звук из клипа — пока клип открыт для всех
create or replace function private.sound_ok(s public.clip_sounds) returns boolean language sql stable security definer set search_path = '' as $$
  select s.deleted_at is null and (s.kind = 'file' or exists (
    select 1 from public.clips c join public.profiles p on p.id = c.user_id
    where c.id = s.clip_id and c.deleted_at is null and c.hidden_at is null and c.visibility = 'all' and p.banned_at is null and p.deleted_at is null));
$$;
create or replace function private.sound_json(s public.clip_sounds) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when s.id is null then null else jsonb_build_object('id', s.id, 'title', s.title, 'kind', s.kind, 'clip_id', s.clip_id,
    'path', case when s.kind = 'file' then s.path else (select path from public.clips where id = s.clip_id) end,
    'dur', s.duration, 'uses', s.uses, 'ok', private.sound_ok(s), 'mine', s.user_id = (select auth.uid()),
    'user', (select jsonb_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path) from public.profiles p where p.id = s.user_id)) end;
$$;

create or replace function private.clip_json(c public.clips) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'user_id', c.user_id, 'kind', c.kind, 'path', c.path, 'photos', c.photos, 'cover', c.cover, 'caption', c.caption, 'w', c.width, 'h', c.height, 'dur', c.duration,
    'visibility', c.visibility, 'allow_comments', c.allow_comments, 'likes', c.likes, 'comments', c.comments, 'shares', c.shares, 'saves', c.saves,
    'views', c.views, 'created_at', c.created_at, 'hidden', c.hidden_at is not null, 'pinned_comment', c.pinned_comment,
    'sound', (select private.sound_json(s) from public.clip_sounds s where s.id = c.sound_id),
    'liked', exists (select 1 from public.clip_likes l where l.clip_id = c.id and l.user_id = (select auth.uid())),
    'saved', exists (select 1 from public.clip_saves s where s.clip_id = c.id and s.user_id = (select auth.uid())),
    'following', exists (select 1 from public.follows f where f.follower = (select auth.uid()) and f.followee = c.user_id),
    'author', (select jsonb_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path,
                 'verified', p.verified, 'premium_until', p.premium_until, 'name_hue', p.name_hue) from public.profiles p where p.id = c.user_id));
$$;

-- хранилища: фото клипов и музыка — открытые (небольшие файлы), загрузка — в свою папку и не во время паузы
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clip_photos', 'clip_photos', true, 5242880, array['image/webp', 'image/jpeg', 'image/png']),
       ('clip_sounds', 'clip_sounds', true, 10485760, array['audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/aac', 'audio/x-m4a', 'audio/m4a', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/webm', 'audio/flac'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists clip_photos_upload on storage.objects;
drop policy if exists clip_photos_delete on storage.objects;
drop policy if exists clip_sounds_upload on storage.objects;
drop policy if exists clip_sounds_delete on storage.objects;
create policy clip_photos_upload on storage.objects for insert to authenticated with check (bucket_id = 'clip_photos' and (storage.foldername(name))[1] = (select auth.uid())::text and not private.clips_paused() and not private.is_banned());
create policy clip_photos_delete on storage.objects for delete to authenticated using (bucket_id = 'clip_photos' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.is_admin_me()));
create policy clip_sounds_upload on storage.objects for insert to authenticated with check (bucket_id = 'clip_sounds' and (storage.foldername(name))[1] = (select auth.uid())::text and not private.clips_paused() and not private.is_banned());
create policy clip_sounds_delete on storage.objects for delete to authenticated using (bucket_id = 'clip_sounds' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.is_admin_me()));

-- своя музыка файлом: сначала файл в clip_sounds, потом запись звука
create or replace function public.sound_create(p_path text, p_title text, p_dur real) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); sz bigint; s public.clip_sounds; t text := left(btrim(coalesce(p_title, '')), 80);
begin
  if me is null or private.is_banned() then raise exception 'not allowed'; end if;
  if private.clips_paused() then raise exception 'paused'; end if;
  if char_length(t) < 1 then raise exception 'bad title'; end if;
  if (storage.foldername(p_path))[1] <> me::text then raise exception 'bad path'; end if;
  if (select count(*) from public.clip_sounds where user_id = me and created_at > now() - interval '1 day') >= 30 then raise exception 'limit'; end if;
  select coalesce((metadata->>'size')::bigint, 0) into sz from storage.objects where bucket_id = 'clip_sounds' and name = p_path;
  if not found then raise exception 'no file'; end if;
  insert into public.clip_sounds (user_id, title, kind, path, size, duration) values (me, t, 'file', p_path, sz, least(greatest(coalesce(p_dur, 0), 0), 3600)) returning * into s;
  return private.sound_json(s);
end $$;

-- переименовать звук может его автор
create or replace function public.sound_rename(p_id bigint, p_title text) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare s public.clip_sounds; t text := left(btrim(coalesce(p_title, '')), 80);
begin
  if char_length(t) < 1 then raise exception 'bad title'; end if;
  update public.clip_sounds set title = t where id = p_id and user_id = (select auth.uid()) and deleted_at is null returning * into s;
  if not found then raise exception 'not allowed'; end if;
  return private.sound_json(s);
end $$;

create or replace function public.sound_get(p_id bigint) returns jsonb language sql stable security definer set search_path = '' as $$
  select private.sound_json(s) || jsonb_build_object('clips', (select count(*) from public.clips c where c.sound_id = s.id and c.deleted_at is null and c.hidden_at is null and c.visibility = 'all'))
  from public.clip_sounds s where s.id = p_id and (s.deleted_at is null or s.user_id = (select auth.uid()));
$$;

-- клипы с этим звуком
create or replace function public.sound_clips(p_id bigint, p_before bigint default null, p_limit int default 30) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare n int := least(greatest(coalesce(p_limit, 30), 1), 60); out jsonb;
begin
  if (select auth.uid()) is null then raise exception 'auth'; end if;
  select coalesce(jsonb_agg(private.clip_json(c) order by c.id desc), '[]') into out
  from (select x.id from public.clips x where x.sound_id = p_id and x.deleted_at is null and private.clip_visible(x.id) and (p_before is null or x.id < p_before)
        order by x.id desc limit n) s join public.clips c on c.id = s.id;
  return out;
end $$;

-- выбор звука: популярные, свои, поиск по названию
create or replace function public.sounds_list(p_q text default '', p_mine boolean default false, p_limit int default 30) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); q text := btrim(coalesce(p_q, '')); n int := least(greatest(coalesce(p_limit, 30), 1), 60); out jsonb;
begin
  if me is null then raise exception 'auth'; end if;
  select coalesce(jsonb_agg(private.sound_json(s) order by k.r desc, k.id desc), '[]') into out from (
    select x.id, (x.uses * 10 + case when x.user_id = me then 5 else 0 end)::real as r from public.clip_sounds x
    where x.deleted_at is null and private.sound_ok(x)
      and (not coalesce(p_mine, false) or x.user_id = me)
      and (q = '' or x.title ilike '%' || replace(replace(replace(left(q, 80), '\', '\\'), '%', '\%'), '_', '\_') || '%')
      and (x.kind = 'file' or x.uses > 0 or x.title <> 'Оригинальный звук' or x.user_id = me or p_mine or q <> '')
    order by 2 desc, x.id desc limit n) k join public.clip_sounds s on s.id = k.id;
  return out;
end $$;

drop function if exists public.clip_create(text, text, text, integer, integer, real, text, boolean);
create or replace function public.clip_create(p_path text, p_cover text, p_caption text, p_w int, p_h int, p_dur real, p_visibility text default 'all', p_comments boolean default true,
  p_kind text default 'video', p_photos text[] default null, p_sound_id bigint default null, p_sound_title text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); sz bigint := 0; c public.clips; cap text := left(btrim(coalesce(p_caption, '')), 1000); snd public.clip_sounds; ph text; n int; mainp text;
begin
  if me is null or private.is_banned() or not exists (select 1 from public.profiles where id = me and deleted_at is null) then raise exception 'not allowed'; end if;
  if private.clips_paused() then raise exception 'paused'; end if;
  if p_visibility not in ('all', 'followers', 'me') then raise exception 'bad visibility'; end if;
  if p_kind not in ('video', 'photos') then raise exception 'bad kind'; end if;
  if p_cover is not null and (storage.foldername(p_cover))[1] <> me::text then raise exception 'bad path'; end if;
  if (select count(*) from public.clips where user_id = me and created_at > now() - interval '1 day') >= 30 then raise exception 'limit'; end if;
  if p_sound_id is not null then
    select * into snd from public.clip_sounds where id = p_sound_id;
    if not found or not private.sound_ok(snd) then raise exception 'sound unavailable'; end if;
  end if;
  if p_kind = 'video' then
    if (storage.foldername(p_path))[1] <> me::text then raise exception 'bad path'; end if;
    select coalesce((metadata->>'size')::bigint, 0) into sz from storage.objects where bucket_id = 'clips' and name = p_path;
    if not found then raise exception 'no file'; end if;
    mainp := p_path;
  else
    n := coalesce(array_length(p_photos, 1), 0);
    if n < 1 or n > 20 then raise exception 'bad photos'; end if;
    foreach ph in array p_photos loop
      if (storage.foldername(ph))[1] <> me::text then raise exception 'bad path'; end if;
      if not exists (select 1 from storage.objects where bucket_id = 'clip_photos' and name = ph) then raise exception 'no file'; end if;
      sz := sz + coalesce((select (metadata->>'size')::bigint from storage.objects where bucket_id = 'clip_photos' and name = ph), 0);
    end loop;
    mainp := 'photos:' || p_photos[1];
  end if;
  insert into public.clips (user_id, kind, path, photos, cover, caption, width, height, duration, size, visibility, allow_comments, sound_id)
  values (me, p_kind, mainp, case when p_kind = 'photos' then p_photos end, p_cover, cap, greatest(1, least(coalesce(p_w, 720), 8000)), greatest(1, least(coalesce(p_h, 1280), 8000)),
          least(greatest(coalesce(p_dur, 0), 0), 200), sz, p_visibility, coalesce(p_comments, true), p_sound_id)
  returning * into c;
  if p_sound_id is not null then
    update public.clip_sounds set uses = uses + 1 where id = p_sound_id;
  elsif p_kind = 'video' then
    -- оригинальный звук видео: с названием, которое дал автор
    insert into public.clip_sounds (user_id, title, kind, clip_id, duration)
    values (me, coalesce(nullif(left(btrim(coalesce(p_sound_title, '')), 80), ''), 'Оригинальный звук'), 'clip', c.id, c.duration) returning * into snd;
    update public.clips set sound_id = snd.id where id = c.id returning * into c;
  end if;
  return private.clip_json(c);
end $$;

-- удаление: вернуть и фото, чтобы приложение убрало файлы
create or replace function public.clip_delete(p_clip bigint) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); c public.clips;
begin
  select * into c from public.clips where id = p_clip and deleted_at is null;
  if not found then raise exception 'not found'; end if;
  if c.user_id <> me and not private.is_admin_me() then raise exception 'not allowed'; end if;
  update public.clips set deleted_at = now() where id = p_clip;
  delete from private.clip_tickets where clip_id = p_clip;
  return jsonb_build_object('path', case when c.kind = 'video' then c.path end, 'cover', c.cover, 'photos', c.photos);
end $$;

-- просмотр: билет и трафик ещё и за звук (своя музыка или видео, из которого взят звук)
create or replace function public.clip_play(p_clip bigint) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); c public.clips; u private.clips_usage; fresh boolean; nb bigint := 0; s public.clip_sounds; src public.clips;
begin
  if me is null then raise exception 'auth'; end if;
  select * into c from public.clips where id = p_clip;
  if not found or not private.clip_visible(p_clip) then raise exception 'not found'; end if;
  select * into u from private.clips_usage where id = 1 for update;
  if u.paused and c.user_id <> me and not private.is_admin_me() then return jsonb_build_object('ok', false, 'paused', true); end if;
  select at > now() - interval '20 minutes' into fresh from private.clip_tickets where user_id = me and clip_id = p_clip;
  if not coalesce(fresh, false) then
    if (select count(*) from private.clip_tickets where user_id = me and at > now() - interval '1 minute') >= 90 then raise exception 'limit'; end if;
    insert into private.clip_tickets (user_id, clip_id, path, at) values (me, p_clip, c.path, now())
      on conflict (user_id, clip_id) do update set at = now(), path = excluded.path;
    nb := greatest(c.size, 0);
    if c.sound_id is not null then
      select * into s from public.clip_sounds where id = c.sound_id;
      if found and private.sound_ok(s) then
        if s.kind = 'file' then nb := nb + greatest(s.size, 0);
        elsif s.clip_id <> c.id then
          select * into src from public.clips where id = s.clip_id;
          if found and not exists (select 1 from private.clip_tickets where user_id = me and clip_id = src.id and at > now() - interval '20 minutes') then
            insert into private.clip_tickets (user_id, clip_id, path, at) values (me, src.id, src.path, now())
              on conflict (user_id, clip_id) do update set at = now(), path = excluded.path;
            nb := nb + greatest(src.size, 0);
          end if;
        end if;
      end if;
    end if;
    update private.clips_usage set served_bytes = served_bytes + nb, updated_at = now() where id = 1 returning * into u;
    if not u.warned and u.served_bytes >= u.limit_bytes * 0.8 then
      update private.clips_usage set warned = true where id = 1;
      perform private.notify_admins('⚠️ Mestario Clips: трафик видео — ' || round(u.served_bytes / 1e9, 1) || ' ГБ из ' || round(u.limit_bytes / 1e9) ||
        ' ГБ (80 %). Когда дойдёт до предела, Клипы встанут на паузу. Управление: Админка → Клипы.');
    end if;
    if not u.paused and u.served_bytes >= u.limit_bytes then
      update private.clips_usage set paused = true where id = 1;
      perform private.notify_admins('⛔ Mestario Clips на паузе: трафик видео дошёл до ' || round(u.served_bytes / 1e9, 1) || ' ГБ (предел ' ||
        round(u.limit_bytes / 1e9) || ' ГБ). Смотреть и публиковать клипы сейчас нельзя. Продолжить (+100 ГБ) или оставить паузу — решите в Админке → Клипы.');
    end if;
  end if;
  return jsonb_build_object('ok', true, 'paused', false);
end $$;

-- прослушать звук в окне звука (без клипа): билет на видео-источник и трафик
create or replace function public.sound_play(p_id bigint) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); s public.clip_sounds; src public.clips;
begin
  if me is null then raise exception 'auth'; end if;
  select * into s from public.clip_sounds where id = p_id;
  if not found or not private.sound_ok(s) then raise exception 'not found'; end if;
  if private.clips_paused() and not private.is_admin_me() then return jsonb_build_object('ok', false, 'paused', true); end if;
  if s.kind = 'clip' then
    select * into src from public.clips where id = s.clip_id;
    if not exists (select 1 from private.clip_tickets where user_id = me and clip_id = src.id and at > now() - interval '20 minutes') then
      insert into private.clip_tickets (user_id, clip_id, path, at) values (me, src.id, src.path, now())
        on conflict (user_id, clip_id) do update set at = now(), path = excluded.path;
      update private.clips_usage set served_bytes = served_bytes + greatest(src.size, 0), updated_at = now() where id = 1;
    end if;
  else
    update private.clips_usage set served_bytes = served_bytes + greatest(s.size, 0), updated_at = now() where id = 1;
  end if;
  return jsonb_build_object('ok', true, 'paused', false);
end $$;

do $$
declare f text;
begin
  foreach f in array array['sound_create(text,text,real)', 'sound_rename(bigint,text)', 'sound_get(bigint)', 'sound_clips(bigint,bigint,integer)', 'sounds_list(text,boolean,integer)',
    'clip_create(text,text,text,integer,integer,real,text,boolean,text,text[],bigint,text)', 'clip_delete(bigint)', 'clip_play(bigint)', 'sound_play(bigint)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
revoke all on function private.sound_json(public.clip_sounds) from public, anon, authenticated;
revoke all on function private.sound_ok(public.clip_sounds) from public, anon, authenticated;
revoke all on function private.clip_json(public.clips) from public, anon, authenticated;
grant select on public.clip_sounds to authenticated;
create policy clip_sounds_read on public.clip_sounds for select to authenticated using (deleted_at is null);
