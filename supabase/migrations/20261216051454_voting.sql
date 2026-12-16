-- ThisOrThis: voting flow.
--
-- next_poll() now
--   * also serves visitors who aren't signed in (they get a guest account only when they first
--     vote, so they need something to look at before that), and
--   * takes a list of poll ids to leave out, so "Skip" doesn't serve the same poll right back.
--
-- The voting rules themselves (one final vote per user per poll, not on your own or hidden
-- polls) are unchanged: see the votes table and its policies in *_init_polls.sql.

drop function public.next_poll();

-- A random active poll the caller hasn't voted on, didn't create, and didn't skip, or null.
-- Runs with the caller's permissions (security invoker), so RLS applies as usual.
-- order by random() is fine for thousands of polls; revisit if the table gets very large.
create function public.next_poll(p_skip uuid[] default '{}')
returns uuid
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_skip uuid[] := coalesce(p_skip, '{}');
begin
  if cardinality(v_skip) > 100 then
    raise exception 'Too many polls to skip (at most 100)' using errcode = '22023';
  end if;

  -- Not signed in: no votes or polls of their own yet. (The votes table isn't readable without a
  -- session, so this branch must not touch it.)
  if v_uid is null then
    return (
      select p.id
        from public.polls p
       where p.status = 'active'
         and p.id <> all (v_skip)
       order by random()
       limit 1
    );
  end if;

  return (
    select p.id
      from public.polls p
     where p.status = 'active'
       and p.creator_id <> v_uid
       and p.id <> all (v_skip)
       and not exists (
         select 1 from public.votes v
          where v.poll_id = p.id and v.voter_id = v_uid
       )
     order by random()
     limit 1
  );
end;
$$;

comment on function public.next_poll is 'Random active poll the caller has not voted on, did not create and did not skip, or null. Works without a session.';

revoke execute on function public.next_poll(uuid[]) from public;
grant execute on function public.next_poll(uuid[]) to anon, authenticated;
