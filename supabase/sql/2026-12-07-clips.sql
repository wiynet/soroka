-- Mestario Clips (этап 1): короткие вертикальные видео — лента, публикация, лайки, сохранения, комментарии,
-- просмотры (для рекомендаций), подписки на авторов, жалобы и предел трафика.
-- Видео лежат в закрытом хранилище «clips»: ссылку на файл можно получить только после clip_play(),
-- который считает трафик. Когда счётчик доходит до предела (100 ГБ), Клипы встают на паузу и админам
-- приходит сообщение; продолжить (+100 ГБ) или сбросить счётчик решают админы в Админке → Клипы.

-- ---------- таблицы ----------
create table if not exists public.clips (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  path text not null unique,
  cover text,
  caption text not null default '' check (char_length(caption) <= 1000),
  width int not null default 720 check (width between 1 and 8000),
  height int not null default 1280 check (height between 1 and 8000),
  duration real not null default 0 check (duration >= 0 and duration <= 200),
  size bigint not null default 0,
  visibility text not null default 'all' check (visibility in ('all', 'followers', 'me')),
  allow_comments boolean not null default true,
  likes int not null default 0,
  comments int not null default 0,
  shares int not null default 0,
  saves int not null default 0,
  views int not null default 0,
  completes int not null default 0,
  pinned_comment bigint,
  hidden_at timestamptz,
  hidden_by uuid,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists clips_user_idx on public.clips (user_id, id desc) where deleted_at is null;
create index if not exists clips_new_idx on public.clips (created_at desc) where deleted_at is null and hidden_at is null;

create table if not exists public.clip_likes (
  clip_id bigint not null references public.clips(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (clip_id, user_id)
);
create index if not exists clip_likes_user_idx on public.clip_likes (user_id, created_at desc);

create table if not exists public.clip_saves (
  clip_id bigint not null references public.clips(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (clip_id, user_id)
);
create index if not exists clip_saves_user_idx on public.clip_saves (user_id, created_at desc);

-- что человек делал с клипом: сколько смотрел, досмотрел ли, сколько раз, пролистнул сразу, «Не интересно»
create table if not exists public.clip_views (
  clip_id bigint not null references public.clips(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  secs real not null default 0,
  done boolean not null default false,
  loops int not null default 0,
  skipped boolean not null default false,
  nope boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (clip_id, user_id)
);
create index if not exists clip_views_user_idx on public.clip_views (user_id, updated_at desc);

create table if not exists public.clip_comments (
  id bigint generated always as identity primary key,
  clip_id bigint not null references public.clips(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  parent_id bigint references public.clip_comments(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  likes int not null default 0,
  replies int not null default 0,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists clip_comments_clip_idx on public.clip_comments (clip_id, id) where deleted_at is null;
create index if not exists clip_comments_user_idx on public.clip_comments (user_id, created_at desc);

create table if not exists public.clip_comment_likes (
  comment_id bigint not null references public.clip_comments(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (comment_id, user_id)
);

-- подписки на авторов (общие для всего Mestario)
create table if not exists public.follows (
  follower uuid not null references public.profiles(id) on delete cascade,
  followee uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower, followee),
  check (follower <> followee)
);
create index if not exists follows_followee_idx on public.follows (followee, created_at desc);

-- билет на просмотр: без него закрытое хранилище не выдаст ссылку на видео (так трафик всегда посчитан)
create table if not exists private.clip_tickets (
  user_id uuid not null,
  clip_id bigint not null,
  path text not null,
  at timestamptz not null default now(),
  primary key (user_id, clip_id)
);
create index if not exists clip_tickets_path_idx on private.clip_tickets (path, user_id);

-- счётчик трафика Клипов и предел
create table if not exists private.clips_usage (
  id int primary key default 1 check (id = 1),
  served_bytes bigint not null default 0,
  limit_bytes bigint not null default 100000000000,
  paused boolean not null default false,
  warned boolean not null default false,
  since timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into private.clips_usage (id) values (1) on conflict do nothing;

alter table public.clips enable row level security;
alter table public.clip_likes enable row level security;
alter table public.clip_saves enable row level security;
alter table public.clip_views enable row level security;
alter table public.clip_comments enable row level security;
alter table public.clip_comment_likes enable row level security;
alter table public.follows enable row level security;
alter table private.clip_tickets enable row level security;
alter table private.clips_usage enable row level security;

-- жалобы: на клип и на комментарий к клипу
alter table public.reports add column if not exists target_clip bigint;
alter table public.reports drop constraint if exists reports_kind_check;
alter table public.reports add constraint reports_kind_check check (kind in ('user', 'chat', 'message', 'clip', 'clip_comment'));

-- ---------- кто что видит ----------
create or replace function private.is_admin_me() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.admins where user_id = (select auth.uid()) and revoked_at is null);
$$;
create or replace function private.clip_visible(p_clip bigint) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.clips c join public.profiles p on p.id = c.user_id
    where c.id = p_clip and c.deleted_at is null and (
      c.user_id = (select auth.uid()) or private.is_admin_me() or (
        c.hidden_at is null and p.banned_at is null and p.deleted_at is null
        and not exists (select 1 from public.user_blocks b where (b.blocker_id = c.user_id and b.blocked_id = (select auth.uid())) or (b.blocker_id = (select auth.uid()) and b.blocked_id = c.user_id))
        and (c.visibility = 'all' or (c.visibility = 'followers' and exists (select 1 from public.follows f where f.follower = (select auth.uid()) and f.followee = c.user_id))))));
$$;

-- таблицы читаются только через функции ниже; напрямую — своё
create policy clips_read on public.clips for select to authenticated using (private.clip_visible(id));
create policy clip_likes_own on public.clip_likes for select to authenticated using (user_id = (select auth.uid()));
create policy clip_saves_own on public.clip_saves for select to authenticated using (user_id = (select auth.uid()));
create policy clip_views_own on public.clip_views for select to authenticated using (user_id = (select auth.uid()));
create policy clip_comments_read on public.clip_comments for select to authenticated using (deleted_at is null and private.clip_visible(clip_id));
create policy clip_comment_likes_own on public.clip_comment_likes for select to authenticated using (user_id = (select auth.uid()));
create policy follows_read on public.follows for select to authenticated using (true);

-- ---------- хранилища ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clips', 'clips', false, 52428800, array['video/mp4', 'video/webm', 'video/quicktime']),
       ('clip_covers', 'clip_covers', true, 524288, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.clips_paused() returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select paused from private.clips_usage where id = 1), false);
$$;
-- ссылку на видео выдаём автору, админу или по свежему билету (его даёт clip_play и считает трафик)
create or replace function private.clip_file_ok(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select (storage.foldername(p_name))[1] = (select auth.uid())::text
      or private.is_admin_me()
      or (not private.clips_paused() and exists (select 1 from private.clip_tickets t where t.path = p_name and t.user_id = (select auth.uid()) and t.at > now() - interval '20 minutes'));
$$;
create policy clips_file_read on storage.objects for select to authenticated using (bucket_id = 'clips' and private.clip_file_ok(name));
create policy clips_file_upload on storage.objects for insert to authenticated with check (bucket_id = 'clips' and (storage.foldername(name))[1] = (select auth.uid())::text and not private.clips_paused() and not private.is_banned());
create policy clips_file_delete on storage.objects for delete to authenticated using (bucket_id = 'clips' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.is_admin_me()));
create policy clip_covers_upload on storage.objects for insert to authenticated with check (bucket_id = 'clip_covers' and (storage.foldername(name))[1] = (select auth.uid())::text and not private.is_banned());
create policy clip_covers_delete on storage.objects for delete to authenticated using (bucket_id = 'clip_covers' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.is_admin_me()));

-- ---------- данные клипа для приложения ----------
create or replace function private.clip_json(c public.clips) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'user_id', c.user_id, 'path', c.path, 'cover', c.cover, 'caption', c.caption, 'w', c.width, 'h', c.height, 'dur', c.duration,
    'visibility', c.visibility, 'allow_comments', c.allow_comments, 'likes', c.likes, 'comments', c.comments, 'shares', c.shares, 'saves', c.saves,
    'views', c.views, 'created_at', c.created_at, 'hidden', c.hidden_at is not null, 'pinned_comment', c.pinned_comment,
    'liked', exists (select 1 from public.clip_likes l where l.clip_id = c.id and l.user_id = (select auth.uid())),
    'saved', exists (select 1 from public.clip_saves s where s.clip_id = c.id and s.user_id = (select auth.uid())),
    'following', exists (select 1 from public.follows f where f.follower = (select auth.uid()) and f.followee = c.user_id),
    'author', (select jsonb_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path,
                 'verified', p.verified, 'premium_until', p.premium_until, 'name_hue', p.name_hue) from public.profiles p where p.id = c.user_id));
$$;

-- лента «Для вас»: простая система баллов — вовлечённость, свежесть, подписка, интерес к автору, случайность;
-- уже досмотренное и «Не интересно» уходят вниз, не больше двух клипов одного автора за порцию
create or replace function public.clips_feed(p_mode text default 'foryou', p_seen bigint[] default '{}', p_limit int default 8)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); n int := least(greatest(coalesce(p_limit, 8), 1), 20); out jsonb;
begin
  if me is null then raise exception 'auth'; end if;
  if p_mode = 'following' then
    select coalesce(jsonb_agg(private.clip_json(c) order by c.id desc), '[]') into out
    from (select x.id from public.clips x join public.follows f on f.followee = x.user_id and f.follower = me
          where x.deleted_at is null and x.hidden_at is null and x.visibility <> 'me' and not (x.id = any(coalesce(p_seen, '{}')))
            and private.clip_visible(x.id)
          order by x.id desc limit n) s join public.clips c on c.id = s.id;
    return out;
  end if;
  with aff as (   -- интерес к авторам: лайки и досмотры за 60 дней
    select c.user_id, count(*)::real as w from public.clip_likes l join public.clips c on c.id = l.clip_id
    where l.user_id = me and l.created_at > now() - interval '60 days' group by c.user_id
    union all
    select c.user_id, 0.5 * count(*)::real from public.clip_views v join public.clips c on c.id = v.clip_id
    where v.user_id = me and v.done and v.updated_at > now() - interval '60 days' group by c.user_id
  ), affs as (select user_id, sum(w) w from aff group by user_id),
  nope as (select distinct c.user_id from public.clip_views v join public.clips c on c.id = v.clip_id where v.user_id = me and v.nope),
  cand as (
    select c.*,
      ((c.likes * 2 + c.comments * 3 + c.shares * 3 + c.saves * 3 + c.completes * 1.5)::float8 / (c.views + 5)) as eng,
      exp(-extract(epoch from now() - c.created_at)::float8 / 3600.0 / 96.0) as fresh,
      (exists (select 1 from public.follows f where f.follower = me and f.followee = c.user_id))::int as fol,
      coalesce((select w from affs where affs.user_id = c.user_id), 0)::float8 as af,
      v.done as seen_done, v.skipped as seen_skip, v.nope as seen_nope, (v.clip_id is not null) as seen
    from public.clips c
    join public.profiles p on p.id = c.user_id and p.banned_at is null and p.deleted_at is null
    left join public.clip_views v on v.clip_id = c.id and v.user_id = me
    where c.deleted_at is null and c.hidden_at is null and c.user_id <> me and not (c.id = any(coalesce(p_seen, '{}')))
      and c.created_at > now() - interval '365 days'
      and not exists (select 1 from public.user_blocks b where (b.blocker_id = c.user_id and b.blocked_id = me) or (b.blocker_id = me and b.blocked_id = c.user_id))
      and (c.visibility = 'all' or (c.visibility = 'followers' and exists (select 1 from public.follows f where f.follower = me and f.followee = c.user_id)))
      and c.user_id not in (select user_id from nope)
      and not coalesce(v.nope, false)
    order by c.id desc limit 600
  ), scored as (
    select cand.*, (1.4 * least(eng, 3) + 1.2 * fresh + 0.9 * fol + 0.45 * ln(1 + af) + random() * 0.9
            - case when seen_done then 2.5 when seen_skip then 3 when seen then 1.5 else 0 end) as score
    from cand
  ), ranked as (
    select scored.*, row_number() over (partition by user_id order by score desc) as rn from scored
  )
  select coalesce(jsonb_agg(private.clip_json(c) order by r.score desc), '[]') into out
  from (select id, score from ranked where rn <= 2 order by score desc limit n) r join public.clips c on c.id = r.id;
  return out;
end $$;

create or replace function public.clip_get(p_id bigint) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.clip_visible(c.id) then private.clip_json(c) end from public.clips c where c.id = p_id;
$$;

-- клипы автора; «likes» и «saved» — только свои
create or replace function public.clips_of(p_user uuid, p_kind text default 'own', p_before bigint default null, p_limit int default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); n int := least(greatest(coalesce(p_limit, 30), 1), 60); out jsonb;
begin
  if me is null then raise exception 'auth'; end if;
  if p_kind = 'likes' then
    if p_user <> me then raise exception 'not allowed'; end if;
    select coalesce(jsonb_agg(private.clip_json(c) order by s.k desc), '[]') into out
    from (select x.id, l.created_at k from public.clip_likes l join public.clips x on x.id = l.clip_id
          where l.user_id = me and x.deleted_at is null and private.clip_visible(x.id) and (p_before is null or x.id < p_before)
          order by l.created_at desc limit n) s join public.clips c on c.id = s.id;
  elsif p_kind = 'saved' then
    if p_user <> me then raise exception 'not allowed'; end if;
    select coalesce(jsonb_agg(private.clip_json(c) order by s.k desc), '[]') into out
    from (select x.id, v.created_at k from public.clip_saves v join public.clips x on x.id = v.clip_id
          where v.user_id = me and x.deleted_at is null and private.clip_visible(x.id) and (p_before is null or x.id < p_before)
          order by v.created_at desc limit n) s join public.clips c on c.id = s.id;
  else
    select coalesce(jsonb_agg(private.clip_json(c) order by c.id desc), '[]') into out
    from (select x.id from public.clips x
          where x.user_id = p_user and x.deleted_at is null and private.clip_visible(x.id) and (p_before is null or x.id < p_before)
          order by x.id desc limit n) s join public.clips c on c.id = s.id;
  end if;
  return out;
end $$;

-- шапка профиля в Клипах: подписчики, подписки, клипы, лайки
create or replace function public.clip_profile(p_user uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'followers', (select count(*) from public.follows where followee = p_user),
    'following', (select count(*) from public.follows where follower = p_user),
    'clips', (select count(*) from public.clips c where c.user_id = p_user and c.deleted_at is null and private.clip_visible(c.id)),
    'likes', (select coalesce(sum(likes), 0) from public.clips where user_id = p_user and deleted_at is null and hidden_at is null),
    'i_follow', exists (select 1 from public.follows where follower = (select auth.uid()) and followee = p_user),
    'follows_me', exists (select 1 from public.follows where followee = (select auth.uid()) and follower = p_user));
$$;

-- ---------- просмотр: билет на файл и счётчик трафика ----------
create or replace function public.clip_play(p_clip bigint) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); c public.clips; u private.clips_usage; fresh boolean; nb bigint := 0;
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
    update private.clips_usage set served_bytes = served_bytes + nb, updated_at = now() where id = 1 returning * into u;
    -- 80 % — предупреждение, 100 % — пауза и сообщение админам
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

-- что человек делал с клипом (для рекомендаций)
create or replace function public.clip_view(p_clip bigint, p_secs real default 0, p_done boolean default false, p_skip boolean default false, p_nope boolean default false)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); old public.clip_views; d real := least(greatest(coalesce(p_secs, 0), 0), 3600);
begin
  if me is null then raise exception 'auth'; end if;
  if not private.clip_visible(p_clip) then return; end if;
  select * into old from public.clip_views where clip_id = p_clip and user_id = me;
  if not found then
    insert into public.clip_views (clip_id, user_id, secs, done, loops, skipped, nope)
    values (p_clip, me, d, coalesce(p_done, false), case when p_done then 1 else 0 end, coalesce(p_skip, false), coalesce(p_nope, false));
    if not exists (select 1 from public.clips where id = p_clip and user_id = me) then
      update public.clips set views = views + 1, completes = completes + (case when p_done then 1 else 0 end) where id = p_clip;
    end if;
  else
    update public.clip_views set secs = greatest(secs, d), done = done or coalesce(p_done, false),
      loops = loops + (case when p_done then 1 else 0 end), skipped = case when p_done or d > 3 then false else skipped or coalesce(p_skip, false) end,
      nope = nope or coalesce(p_nope, false), updated_at = now()
    where clip_id = p_clip and user_id = me;
    if p_done and not old.done and not exists (select 1 from public.clips where id = p_clip and user_id = me) then
      update public.clips set completes = completes + 1 where id = p_clip;
    end if;
  end if;
end $$;

-- ---------- публикация и удаление ----------
create or replace function public.clip_create(p_path text, p_cover text, p_caption text, p_w int, p_h int, p_dur real, p_visibility text default 'all', p_comments boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); sz bigint; c public.clips; cap text := left(btrim(coalesce(p_caption, '')), 1000);
begin
  if me is null or private.is_banned() or not exists (select 1 from public.profiles where id = me and deleted_at is null) then raise exception 'not allowed'; end if;
  if private.clips_paused() then raise exception 'paused'; end if;
  if p_visibility not in ('all', 'followers', 'me') then raise exception 'bad visibility'; end if;
  if (storage.foldername(p_path))[1] <> me::text or (p_cover is not null and (storage.foldername(p_cover))[1] <> me::text) then raise exception 'bad path'; end if;
  if (select count(*) from public.clips where user_id = me and created_at > now() - interval '1 day') >= 30 then raise exception 'limit'; end if;
  select coalesce((metadata->>'size')::bigint, 0) into sz from storage.objects where bucket_id = 'clips' and name = p_path;
  if not found then raise exception 'no file'; end if;
  insert into public.clips (user_id, path, cover, caption, width, height, duration, size, visibility, allow_comments)
  values (me, p_path, p_cover, cap, greatest(1, least(coalesce(p_w, 720), 8000)), greatest(1, least(coalesce(p_h, 1280), 8000)),
          least(greatest(coalesce(p_dur, 0), 0), 200), sz, p_visibility, coalesce(p_comments, true))
  returning * into c;
  return private.clip_json(c);
end $$;

create or replace function public.clip_update(p_clip bigint, p_caption text, p_visibility text, p_comments boolean) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); c public.clips;
begin
  if p_visibility not in ('all', 'followers', 'me') then raise exception 'bad visibility'; end if;
  update public.clips set caption = left(btrim(coalesce(p_caption, '')), 1000), visibility = p_visibility, allow_comments = coalesce(p_comments, true)
  where id = p_clip and user_id = me and deleted_at is null returning * into c;
  if not found then raise exception 'not found'; end if;
  return private.clip_json(c);
end $$;

-- удалить: автор — свой, админ — любой (тогда автору приходит уведомление не нужно — клип просто пропадает)
create or replace function public.clip_delete(p_clip bigint) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); c public.clips;
begin
  select * into c from public.clips where id = p_clip and deleted_at is null;
  if not found then raise exception 'not found'; end if;
  if c.user_id <> me and not private.is_admin_me() then raise exception 'not allowed'; end if;
  update public.clips set deleted_at = now() where id = p_clip;
  delete from private.clip_tickets where clip_id = p_clip;
  return jsonb_build_object('path', c.path, 'cover', c.cover);
end $$;

-- админ: скрыть из ленты (по жалобе) или вернуть
create or replace function public.clip_hide(p_clip bigint, p_on boolean) returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not private.is_admin_me() then raise exception 'not allowed'; end if;
  update public.clips set hidden_at = case when p_on then now() end, hidden_by = case when p_on then (select auth.uid()) end where id = p_clip;
end $$;

-- ---------- лайки, сохранения, репосты, подписки ----------
create or replace function public.clip_like(p_clip bigint, p_on boolean) returns int language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); n int;
begin
  if me is null or private.is_banned() then raise exception 'not allowed'; end if;
  if not private.clip_visible(p_clip) then raise exception 'not found'; end if;
  if p_on then
    insert into public.clip_likes (clip_id, user_id) values (p_clip, me) on conflict do nothing;
    get diagnostics n = row_count;
    if n > 0 then update public.clips set likes = likes + 1 where id = p_clip; end if;
  else
    delete from public.clip_likes where clip_id = p_clip and user_id = me;
    get diagnostics n = row_count;
    if n > 0 then update public.clips set likes = greatest(likes - 1, 0) where id = p_clip; end if;
  end if;
  return (select likes from public.clips where id = p_clip);
end $$;

create or replace function public.clip_save(p_clip bigint, p_on boolean) returns int language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); n int;
begin
  if me is null then raise exception 'auth'; end if;
  if not private.clip_visible(p_clip) then raise exception 'not found'; end if;
  if p_on then
    insert into public.clip_saves (clip_id, user_id) values (p_clip, me) on conflict do nothing;
    get diagnostics n = row_count;
    if n > 0 then update public.clips set saves = saves + 1 where id = p_clip; end if;
  else
    delete from public.clip_saves where clip_id = p_clip and user_id = me;
    get diagnostics n = row_count;
    if n > 0 then update public.clips set saves = greatest(saves - 1, 0) where id = p_clip; end if;
  end if;
  return (select saves from public.clips where id = p_clip);
end $$;

create or replace function public.clip_shared(p_clip bigint) returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not private.clip_visible(p_clip) then return; end if;
  update public.clips set shares = shares + 1 where id = p_clip;
end $$;

create or replace function public.follow_user(p_user uuid, p_on boolean) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null or private.is_banned() then raise exception 'not allowed'; end if;
  if p_user = me then raise exception 'self'; end if;
  if p_on then
    if not exists (select 1 from public.profiles where id = p_user and deleted_at is null and banned_at is null) then raise exception 'not found'; end if;
    if exists (select 1 from public.user_blocks b where (b.blocker_id = p_user and b.blocked_id = me) or (b.blocker_id = me and b.blocked_id = p_user)) then raise exception 'blocked'; end if;
    if (select count(*) from public.follows where follower = me and created_at > now() - interval '1 hour') >= 200 then raise exception 'limit'; end if;
    insert into public.follows (follower, followee) values (me, p_user) on conflict do nothing;
  else
    delete from public.follows where follower = me and followee = p_user;
  end if;
  return public.clip_profile(p_user);
end $$;

-- ---------- комментарии ----------
-- фильтр нежелательных слов: корни мата заменяются звёздочками
create or replace function private.clip_clean(t text) returns text language sql immutable set search_path = '' as $$
  select regexp_replace(t, '(?i)\m(х[уy][йеёяию]\w*|п[иi]зд\w*|[её]б[аеиуы]\w*|бл[яе]д\w*|бля\M|муд[аи]к\w*|п[иi]д[оа]р\w*|сук[аи]\M|f+u+c+k\w*|sh[i1]t\w*|bitch\w*)', '***', 'g');
$$;

create or replace function public.clip_comments_list(p_clip bigint, p_sort text default 'top', p_parent bigint default null, p_after bigint default null, p_limit int default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); n int := least(greatest(coalesce(p_limit, 30), 1), 60); pin bigint; out jsonb;
begin
  if me is null or not private.clip_visible(p_clip) then raise exception 'not found'; end if;
  select pinned_comment into pin from public.clips where id = p_clip;
  select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'parent_id', k.parent_id, 'body', k.body, 'likes', k.likes, 'replies', k.replies,
      'created_at', k.created_at, 'pinned', k.id = pin, 'liked', exists (select 1 from public.clip_comment_likes l where l.comment_id = k.id and l.user_id = me),
      'author', (select jsonb_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path, 'verified', p.verified,
                 'premium_until', p.premium_until, 'name_hue', p.name_hue) from public.profiles p where p.id = k.user_id))
    order by k.ord), '[]') into out
  from (
    select x.*, row_number() over (order by
        case when p_parent is null and x.id = pin then 0 else 1 end,
        case when p_parent is null and p_sort = 'top' then -(x.likes * 3 + x.replies * 2) else 0 end,
        case when p_parent is not null then x.id else -x.id end) as ord
    from public.clip_comments x
    join public.profiles p on p.id = x.user_id and p.banned_at is null and p.deleted_at is null
    where x.clip_id = p_clip and x.deleted_at is null and x.parent_id is not distinct from p_parent
      and not exists (select 1 from public.user_blocks b where b.blocker_id = me and b.blocked_id = x.user_id)
    order by ord offset coalesce(p_after, 0) limit n) k;
  return out;
end $$;

create or replace function public.clip_comment(p_clip bigint, p_body text, p_parent bigint default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); c public.clips; t text := btrim(coalesce(p_body, '')); par public.clip_comments; k public.clip_comments;
begin
  if me is null or private.is_banned() then raise exception 'not allowed'; end if;
  select * into c from public.clips where id = p_clip and deleted_at is null;
  if not found or not private.clip_visible(p_clip) then raise exception 'not found'; end if;
  if not c.allow_comments and c.user_id <> me then raise exception 'comments off'; end if;
  if exists (select 1 from public.user_blocks b where b.blocker_id = c.user_id and b.blocked_id = me) then raise exception 'not allowed'; end if;
  if char_length(t) < 1 or char_length(t) > 1000 then raise exception 'bad text'; end if;
  if (select count(*) from public.clip_comments where user_id = me and created_at > now() - interval '1 minute') >= 8 then raise exception 'limit'; end if;
  if p_parent is not null then
    select * into par from public.clip_comments where id = p_parent and clip_id = p_clip and deleted_at is null;
    if not found then raise exception 'not found'; end if;
    if par.parent_id is not null then p_parent := par.parent_id; end if;   -- ответы — в одну ветку под корневым комментарием
  end if;
  insert into public.clip_comments (clip_id, user_id, parent_id, body) values (p_clip, me, p_parent, private.clip_clean(t)) returning * into k;
  update public.clips set comments = comments + 1 where id = p_clip;
  if p_parent is not null then update public.clip_comments set replies = replies + 1 where id = p_parent; end if;
  return jsonb_build_object('id', k.id, 'parent_id', k.parent_id, 'body', k.body, 'likes', 0, 'replies', 0, 'created_at', k.created_at, 'pinned', false, 'liked', false,
    'author', (select jsonb_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path, 'verified', p.verified,
               'premium_until', p.premium_until, 'name_hue', p.name_hue) from public.profiles p where p.id = me));
end $$;

-- удалить комментарий: свой, любой под своим клипом, админ — любой
create or replace function public.clip_comment_delete(p_id bigint) returns void language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); k public.clip_comments; clip_owner uuid; n int;
begin
  select * into k from public.clip_comments where id = p_id and deleted_at is null;
  if not found then raise exception 'not found'; end if;
  select user_id into clip_owner from public.clips where id = k.clip_id;
  if k.user_id <> me and clip_owner <> me and not private.is_admin_me() then raise exception 'not allowed'; end if;
  update public.clip_comments set deleted_at = now() where (id = p_id or parent_id = p_id) and deleted_at is null;
  get diagnostics n = row_count;
  update public.clips set comments = greatest(comments - n, 0), pinned_comment = case when pinned_comment = p_id then null else pinned_comment end where id = k.clip_id;
  if k.parent_id is not null then update public.clip_comments set replies = greatest(replies - 1, 0) where id = k.parent_id; end if;
end $$;

create or replace function public.clip_comment_like(p_id bigint, p_on boolean) returns int language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); k public.clip_comments; n int;
begin
  if me is null or private.is_banned() then raise exception 'not allowed'; end if;
  select * into k from public.clip_comments where id = p_id and deleted_at is null;
  if not found or not private.clip_visible(k.clip_id) then raise exception 'not found'; end if;
  if p_on then
    insert into public.clip_comment_likes (comment_id, user_id) values (p_id, me) on conflict do nothing;
    get diagnostics n = row_count;
    if n > 0 then update public.clip_comments set likes = likes + 1 where id = p_id; end if;
  else
    delete from public.clip_comment_likes where comment_id = p_id and user_id = me;
    get diagnostics n = row_count;
    if n > 0 then update public.clip_comments set likes = greatest(likes - 1, 0) where id = p_id; end if;
  end if;
  return (select likes from public.clip_comments where id = p_id);
end $$;

-- закрепить комментарий может автор клипа (один, корневой)
create or replace function public.clip_comment_pin(p_clip bigint, p_id bigint) returns void language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if p_id is not null and not exists (select 1 from public.clip_comments where id = p_id and clip_id = p_clip and parent_id is null and deleted_at is null) then raise exception 'not found'; end if;
  update public.clips set pinned_comment = p_id where id = p_clip and user_id = me and deleted_at is null;
  if not found then raise exception 'not allowed'; end if;
end $$;

-- ---------- жалобы: на клип и на комментарий (тот же send_report, номер — в p_message) ----------
create or replace function public.send_report(p_kind text, p_user uuid, p_chat uuid, p_message bigint, p_reason text, p_comment text)
returns bigint language plpgsql security definer set search_path = '' as $function$
declare me uuid := (select auth.uid()); note text := nullif(left(btrim(coalesce(p_comment, '')), 500), '');
        tu uuid; tc uuid; tm bigint; tk bigint; snap text; m public.messages; c public.chats; cl public.clips; ck public.clip_comments; rid bigint;
begin
  if me is null or private.is_banned() or not exists (select 1 from public.profiles where id = me) then raise exception 'not allowed'; end if;
  if p_reason is null or p_reason not in ('spam','abuse','violence','adult','child','fraud','fake','illegal','personal','other') then raise exception 'bad reason'; end if;
  if p_reason = 'other' and note is null then raise exception 'need comment'; end if;
  if (select count(*) from public.reports where reporter_id = me and created_at > now() - interval '1 day') >= 3 then raise exception 'too many'; end if;
  if p_kind = 'user' then
    if p_user is null or p_user = me or not exists (select 1 from public.profiles where id = p_user) then raise exception 'not found'; end if;
    tu := p_user;
    select '@' || username || ' · ' || display_name into snap from public.profiles where id = p_user;
  elsif p_kind = 'chat' then
    select * into c from public.chats where id = p_chat and is_group and deleted_at is null;
    if not found then raise exception 'not found'; end if;
    if c.is_private and not private.is_chat_member(p_chat) then raise exception 'not found'; end if;
    tc := c.id; tu := c.created_by;
    snap := case when c.is_channel then 'Канал: ' else 'Группа: ' end || coalesce(c.title, '') || coalesce(' · @' || c.username, '');
  elsif p_kind = 'message' then
    select * into m from public.messages where id = p_message and deleted_at is null;
    if not found or not private.is_chat_member(m.chat_id) then raise exception 'not found'; end if;
    if m.sender_id = me then raise exception 'own message'; end if;
    tm := m.id; tc := m.chat_id; tu := m.sender_id;
    snap := left(coalesce(nullif(m.body, ''), case when m.file_name is not null then 'Файл: ' || m.file_name else 'Вложение' end), 400);
  elsif p_kind = 'clip' then
    select * into cl from public.clips where id = p_message and deleted_at is null;
    if not found or not private.clip_visible(cl.id) then raise exception 'not found'; end if;
    if cl.user_id = me then raise exception 'own message'; end if;
    tk := cl.id; tu := cl.user_id;
    snap := 'Клип №' || cl.id || coalesce(': ' || nullif(left(cl.caption, 300), ''), '');
  elsif p_kind = 'clip_comment' then
    select * into ck from public.clip_comments where id = p_message and deleted_at is null;
    if not found or not private.clip_visible(ck.clip_id) then raise exception 'not found'; end if;
    if ck.user_id = me then raise exception 'own message'; end if;
    tk := ck.clip_id; tu := ck.user_id; tm := null;
    snap := 'Комментарий к клипу №' || ck.clip_id || ': ' || left(ck.body, 350);
  else
    raise exception 'bad kind';
  end if;
  if exists (select 1 from public.reports r where r.reporter_id = me and r.status = 'open' and r.kind = p_kind
               and r.target_user is not distinct from tu and r.target_chat is not distinct from tc and r.target_message is not distinct from tm
               and r.target_clip is not distinct from tk and (p_kind <> 'clip_comment' or r.snapshot = snap)) then
    raise exception 'duplicate';
  end if;
  insert into public.reports (reporter_id, kind, target_user, target_chat, target_message, target_clip, reason, comment, snapshot)
  values (me, p_kind, tu, tc, tm, tk, p_reason, note, snap) returning id into rid;
  return rid;
end $function$;

-- ---------- админка: трафик, пауза, продолжение ----------
create or replace function public.clips_admin_stats() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u private.clips_usage;
begin
  if not private.is_admin_me() then raise exception 'not allowed'; end if;
  select * into u from private.clips_usage where id = 1;
  return jsonb_build_object('served', u.served_bytes, 'limit', u.limit_bytes, 'paused', u.paused, 'since', u.since,
    'stored', (select coalesce(sum(size), 0) from public.clips where deleted_at is null),
    'clips', (select count(*) from public.clips where deleted_at is null),
    'today', (select count(*) from public.clips where created_at > now() - interval '1 day'),
    'views', (select coalesce(sum(views), 0) from public.clips));
end $$;
-- p_action: continue — +100 ГБ к пределу и снять паузу; reset — обнулить счётчик (новый месяц) и снять паузу; pause / resume
create or replace function public.clips_admin_set(p_action text) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare who text;
begin
  if not private.is_admin_me() then raise exception 'not allowed'; end if;
  select coalesce('@' || username, display_name) into who from public.profiles where id = (select auth.uid());
  if p_action = 'continue' then
    update private.clips_usage set limit_bytes = greatest(limit_bytes, served_bytes) + 100000000000, paused = false, warned = false, updated_at = now() where id = 1;
    perform private.notify_admins('▶️ Mestario Clips снова работают: ' || who || ' продлил(а) предел трафика ещё на 100 ГБ.');
  elsif p_action = 'reset' then
    update private.clips_usage set served_bytes = 0, limit_bytes = 100000000000, paused = false, warned = false, since = now(), updated_at = now() where id = 1;
    perform private.notify_admins('🔄 Mestario Clips: ' || who || ' обнулил(а) счётчик трафика (предел снова 100 ГБ), Клипы работают.');
  elsif p_action = 'pause' then
    update private.clips_usage set paused = true, updated_at = now() where id = 1;
    perform private.notify_admins('⏸ Mestario Clips поставлены на паузу: ' || who || '.');
  elsif p_action = 'resume' then
    update private.clips_usage set paused = false, updated_at = now() where id = 1;
    perform private.notify_admins('▶️ Mestario Clips сняты с паузы: ' || who || '.');
  else
    raise exception 'bad action';
  end if;
  return public.clips_admin_stats();
end $$;

-- состояние для всех: на паузе ли Клипы
create or replace function public.clips_state() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('paused', private.clips_paused());
$$;

-- права: функции только для вошедших
do $$
declare f text;
begin
  foreach f in array array['clips_feed(text,bigint[],integer)', 'clip_get(bigint)', 'clips_of(uuid,text,bigint,integer)', 'clip_profile(uuid)', 'clip_play(bigint)',
    'clip_view(bigint,real,boolean,boolean,boolean)', 'clip_create(text,text,text,integer,integer,real,text,boolean)', 'clip_update(bigint,text,text,boolean)',
    'clip_delete(bigint)', 'clip_hide(bigint,boolean)', 'clip_like(bigint,boolean)', 'clip_save(bigint,boolean)', 'clip_shared(bigint)', 'follow_user(uuid,boolean)',
    'clip_comments_list(bigint,text,bigint,bigint,integer)', 'clip_comment(bigint,text,bigint)', 'clip_comment_delete(bigint)', 'clip_comment_like(bigint,boolean)',
    'clip_comment_pin(bigint,bigint)', 'clips_admin_stats()', 'clips_admin_set(text)', 'clips_state()'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
revoke all on function private.clip_json(public.clips) from public, anon, authenticated;
revoke all on function private.clip_clean(text) from public, anon, authenticated;
grant execute on function private.clip_visible(bigint) to authenticated;
grant execute on function private.clip_file_ok(text) to authenticated;
grant execute on function private.clips_paused() to authenticated;
grant execute on function private.is_admin_me() to authenticated;
grant select on public.clips, public.clip_likes, public.clip_saves, public.clip_views, public.clip_comments, public.clip_comment_likes, public.follows to authenticated;

-- поиск по клипам: подпись, #хештег или @автор
create or replace function public.clips_search(p_q text, p_limit int default 30) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); q text := btrim(coalesce(p_q, '')); n int := least(greatest(coalesce(p_limit, 30), 1), 60); pat text; u text; out jsonb;
begin
  if me is null then raise exception 'auth'; end if;
  if char_length(q) < 2 then return '[]'; end if;
  pat := '%' || replace(replace(replace(left(q, 80), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  u := replace(replace(replace(lower(left(case when q like '@%' then substr(q, 2) else q end, 40)), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  select coalesce(jsonb_agg(private.clip_json(c) order by s.r desc, s.id desc), '[]') into out
  from (select x.id, (x.likes * 2 + x.comments * 3 + x.views * 0.1) as r from public.clips x join public.profiles p on p.id = x.user_id
        where x.deleted_at is null and x.hidden_at is null and x.visibility <> 'me'
          and (case when q like '@%' then p.username like u else x.caption ilike pat or p.username like u end)
          and private.clip_visible(x.id)
        order by 2 desc, x.id desc limit n) s join public.clips c on c.id = s.id;
  return out;
end $$;
revoke all on function public.clips_search(text, integer) from public, anon;
grant execute on function public.clips_search(text, integer) to authenticated;
