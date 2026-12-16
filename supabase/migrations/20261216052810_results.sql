-- ThisOrThis: results.
--
-- Rule: you see a poll's vote counts only after you've voted on it, or if you created it.
-- Until now the count columns were readable by anyone, so this hides them (column privileges)
-- and serves counts only through functions that check the rule:
--   * poll_results(poll_id): per-option counts, for voters and the creator
--   * my_polls(): the caller's own polls with their totals
--
-- New columns added to these tables later are NOT readable until granted below.

-------------------------------------------------------------------------------
-- Hide the count columns
-------------------------------------------------------------------------------

revoke select on public.polls, public.poll_options from anon, authenticated;

grant select (id, creator_id, title, category, tags, status, created_at) on public.polls to anon, authenticated;
grant select (id, poll_id, position, label, image_path) on public.poll_options to anon, authenticated;

-------------------------------------------------------------------------------
-- poll_results(): counts for one poll, only for its voters and its creator
-------------------------------------------------------------------------------

create function public.poll_results(p_poll_id uuid)
returns table (option_id uuid, "position" smallint, vote_count integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_creator uuid;
  v_status public.poll_status;
begin
  if v_uid is null then
    raise exception 'Vote first to see the results' using errcode = '42501';
  end if;

  select p.creator_id, p.status into v_creator, v_status from public.polls p where p.id = p_poll_id;

  -- Hidden/removed polls are visible only to their creator (same as the polls RLS policy).
  if v_creator is null or (v_status <> 'active' and v_creator <> v_uid) then
    raise exception 'Poll not found' using errcode = 'P0002';
  end if;

  if v_creator <> v_uid and not exists (
    select 1 from public.votes v where v.poll_id = p_poll_id and v.voter_id = v_uid
  ) then
    raise exception 'Vote first to see the results' using errcode = '42501';
  end if;

  return query
    select o.id, o.position, o.vote_count
      from public.poll_options o
     where o.poll_id = p_poll_id
     order by o.position;
end;
$$;

comment on function public.poll_results is 'Vote counts per option. Only for people who voted on the poll, and its creator.';

-------------------------------------------------------------------------------
-- my_polls(): the caller's own polls, newest first, with totals
-------------------------------------------------------------------------------

create function public.my_polls(p_limit integer default 50)
returns table (
  id uuid,
  title text,
  status public.poll_status,
  total_votes integer,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.title, p.status, p.total_votes, p.created_at
    from public.polls p
   where p.creator_id = (select auth.uid())
   order by p.created_at desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

comment on function public.my_polls is 'The caller''s own polls (newest first, max 200) with total votes.';

revoke execute on function public.poll_results(uuid) from public, anon;
grant execute on function public.poll_results(uuid) to authenticated;
revoke execute on function public.my_polls(integer) from public, anon;
grant execute on function public.my_polls(integer) to authenticated;
