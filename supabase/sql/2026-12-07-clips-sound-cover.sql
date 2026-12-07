-- Mestario Clips: аватарка звука. Автор своего звука ставит картинку (файл в clip_covers/<uid>/...),
-- у песен Apple Music — обложка альбома, иначе клиент показывает аватарку автора.
alter table public.clip_sounds add column if not exists cover text;

create or replace function private.sound_json(s public.clip_sounds) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when s.id is null then null else jsonb_build_object('id', s.id, 'title', s.title, 'kind', s.kind, 'clip_id', s.clip_id,
    'path', case when s.kind in ('file', 'apple') then s.path else (select path from public.clips where id = s.clip_id) end,
    'dur', s.duration, 'uses', s.uses, 'ok', private.sound_ok(s), 'mine', s.user_id = (select auth.uid()),
    'artist', s.artist, 'artwork', s.artwork, 'track_url', s.track_url, 'cover', s.cover,
    'user', (select jsonb_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path) from public.profiles p where p.id = s.user_id)) end;
$$;

-- поставить/убрать аватарку своего звука (не песни Apple Music); возвращает звук и старый путь, чтобы клиент удалил файл
create or replace function public.sound_set_cover(p_id bigint, p_path text) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); s public.clip_sounds; old text;
begin
  if me is null or private.is_banned() then raise exception 'not allowed'; end if;
  if p_path is not null then
    if char_length(p_path) > 200 or p_path !~ ('^' || me::text || '/snd-[A-Za-z0-9_-]+\.(webp|jpg|jpeg|png)$') then raise exception 'bad path'; end if;
    if not exists (select 1 from storage.objects where bucket_id = 'clip_covers' and name = p_path) then raise exception 'no file'; end if;
  end if;
  select cover into old from public.clip_sounds where id = p_id and user_id = me and deleted_at is null and kind <> 'apple' for update;
  if not found then raise exception 'not allowed'; end if;
  update public.clip_sounds set cover = p_path where id = p_id returning * into s;
  return private.sound_json(s) || jsonb_build_object('old_cover', case when old is distinct from p_path then old end);
end $$;
revoke all on function public.sound_set_cover(bigint, text) from public, anon;
grant execute on function public.sound_set_cover(bigint, text) to authenticated;
