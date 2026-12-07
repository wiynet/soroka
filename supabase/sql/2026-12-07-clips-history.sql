-- Mestario Clips: вниз — только новые клипы, просмотренные — выше, в истории (листать вверх)
create or replace function public.clips_feed(p_mode text default 'foryou', p_seen bigint[] default '{}', p_limit int default 8)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); n int := least(greatest(coalesce(p_limit, 8), 1), 20); out jsonb;
begin
  if me is null then raise exception 'auth'; end if;
  if p_mode = 'following' then
    select coalesce(jsonb_agg(private.clip_json(c) order by c.id desc), '[]') into out
    from (select x.id from public.clips x join public.follows f on f.followee = x.user_id and f.follower = me
          where x.deleted_at is null and x.hidden_at is null and x.visibility <> 'me' and not (x.id = any(coalesce(p_seen, '{}')))
            and not exists (select 1 from public.clip_views v where v.clip_id = x.id and v.user_id = me)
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
      and v.clip_id is null   -- просмотренные вниз не показываем: они в истории выше (clips_history)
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

-- история: уже просмотренные клипы (последние сверху) — лента показывает их, только если листать вверх
create or replace function public.clips_history(p_mode text default 'foryou', p_before timestamptz default null, p_before_id bigint default null, p_limit int default 10)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); n int := least(greatest(coalesce(p_limit, 10), 1), 30); out jsonb;
begin
  if me is null then raise exception 'auth'; end if;
  select coalesce(jsonb_agg(private.clip_json(c) || jsonb_build_object('seen_at', k.at) order by k.at desc, k.id desc), '[]') into out
  from (select v.clip_id as id, v.updated_at as at from public.clip_views v join public.clips x on x.id = v.clip_id
        where v.user_id = me and not v.nope and x.user_id <> me and x.deleted_at is null and x.hidden_at is null
          and (p_before is null or (v.updated_at, v.clip_id) < (p_before, coalesce(p_before_id, 9223372036854775807)))
          and (coalesce(p_mode, 'foryou') <> 'following' or exists (select 1 from public.follows f where f.follower = me and f.followee = x.user_id))
          and private.clip_visible(x.id)
        order by v.updated_at desc, v.clip_id desc limit n) k join public.clips c on c.id = k.id;
  return out;
end $$;
revoke all on function public.clips_history(text, timestamptz, bigint, int) from public, anon;
grant execute on function public.clips_history(text, timestamptz, bigint, int) to authenticated;
