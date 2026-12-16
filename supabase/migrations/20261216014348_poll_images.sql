-- ThisOrThis: images for poll options.
--
-- Images live in the private Storage bucket "poll-images" at "<uploader id>/<random uuid>.<webp|jpg>".
-- Apps upload through the Storage API, which runs every request as the signed-in user, so the
-- Row Level Security policies below decide what each user may do. Nobody can choose their own
-- file name pattern, overwrite a file, or see images of polls they're not allowed to see.
--
-- Flow: the app shrinks the image, uploads it, then passes its path to create_poll(), which
-- checks that the caller really uploaded that file.

-------------------------------------------------------------------------------
-- The bucket. Size and type limits are enforced by the Storage API itself.
-------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'poll-images',
  'poll-images',
  false,                               -- private: every read goes through the select policy below
  2097152,                             -- 2 MiB (apps shrink images to well under this)
  array['image/webp', 'image/jpeg']
);

-------------------------------------------------------------------------------
-- Helper for the upload limit
-------------------------------------------------------------------------------

-- A policy on storage.objects can't query storage.objects itself (Postgres reports infinite
-- recursion), so the count runs in a SECURITY DEFINER function. It lives in a "private" schema,
-- which the Data API doesn't expose, so it can't be called as an RPC endpoint.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- How many poll images the current user uploaded in the last 24 hours.
create function private.poll_image_uploads_last_day()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)
    from storage.objects
   where bucket_id = 'poll-images'
     and owner_id = (select auth.uid())::text
     and created_at > now() - interval '1 day';
$$;

revoke execute on function private.poll_image_uploads_last_day() from public, anon;
grant execute on function private.poll_image_uploads_last_day() to authenticated;

-------------------------------------------------------------------------------
-- Storage policies (storage.objects already has RLS enabled by Supabase)
-------------------------------------------------------------------------------

-- Upload: full accounts only, into their own folder, with a server-style random file name,
-- at most 100 uploads per rolling day (20 polls x 4 options, plus room for retries).
-- The daily count isn't serialized, so a burst of parallel uploads could slightly exceed it;
-- that's acceptable for an abuse limit.
create policy "full accounts can upload poll images to their own folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'poll-images'
    and owner_id = (select auth.uid())::text
    and not coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false)
    and name ~ (
      '^' || (select auth.uid())::text
      || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$'
    )
    and (select private.poll_image_uploads_last_day()) < 100
  );

-- View (including signed URLs): your own uploads, plus any image used by a poll you can see.
-- poll_options is itself filtered by RLS, so images of hidden/removed polls disappear for
-- everyone except their creator.
create policy "poll images are readable when used by a visible poll"
  on storage.objects for select
  to anon, authenticated
  using (
    bucket_id = 'poll-images'
    and (
      owner_id = (select auth.uid())::text
      or exists (select 1 from public.poll_options o where o.image_path = name)
    )
  );

-- Delete: only your own images, and only while no poll uses them (e.g. an image picked and then
-- removed before posting, or left over after deleting a poll).
create policy "users can delete their own unused poll images"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'poll-images'
    and owner_id = (select auth.uid())::text
    and not exists (select 1 from public.poll_options o where o.image_path = name)
  );

-- No update policy on purpose: images can't be overwritten (no upsert), so a poll can't change
-- after people have voted on it.

-- The policies above look up options by image path.
create index poll_options_image_path_idx on public.poll_options (image_path) where image_path is not null;

-------------------------------------------------------------------------------
-- create_poll(): images must be real uploads by the caller, and not repeated within a poll
-------------------------------------------------------------------------------

create or replace function public.create_poll(
  p_options jsonb,
  p_title text default null,
  p_category text default null,
  p_tags text[] default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_poll_id uuid;
  v_option jsonb;
  v_position smallint := 0;
  v_label text;
  v_image_path text;
  v_tags text[];
  v_count integer;
begin
  if v_uid is null then
    raise exception 'You must be signed in to create a poll' using errcode = '42501';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Create an account to post polls' using errcode = '42501';
  end if;

  if jsonb_typeof(p_options) is distinct from 'array' then
    raise exception 'Options must be a list' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_options);
  if v_count < 2 or v_count > 4 then
    raise exception 'A poll needs 2 to 4 options (got %)', v_count using errcode = '22023';
  end if;

  -- Normalize tags: trimmed, lowercase, non-empty, unique, max 30 chars each.
  select coalesce(array_agg(distinct t), '{}')
    into v_tags
    from (select lower(btrim(x)) as t from unnest(coalesce(p_tags, '{}')) as x) s
   where t <> '';
  if exists (select 1 from unnest(v_tags) t where char_length(t) > 30) then
    raise exception 'Tags can be at most 30 characters' using errcode = '22023';
  end if;

  -- Serialize this user's poll creation so the daily limit can't be raced.
  perform 1 from public.profiles where id = v_uid for update;
  if (select count(*) from public.polls
       where creator_id = v_uid and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Daily limit reached: you can create up to 20 polls per day' using errcode = 'P0001';
  end if;

  insert into public.polls (creator_id, title, category, tags)
  values (v_uid, nullif(btrim(p_title), ''), nullif(lower(btrim(p_category)), ''), v_tags)
  returning id into v_poll_id;

  for v_option in select value from jsonb_array_elements(p_options) loop
    v_position := v_position + 1;
    if jsonb_typeof(v_option) is distinct from 'object' then
      raise exception 'Option % is not valid', v_position using errcode = '22023';
    end if;

    v_label := nullif(btrim(v_option ->> 'label'), '');
    v_image_path := nullif(btrim(v_option ->> 'image_path'), '');

    if v_label is null and v_image_path is null then
      raise exception 'Option % needs text or an image', v_position using errcode = '22023';
    end if;
    -- The image must be a file the caller uploaded to the poll-images bucket. (Uploads can only
    -- go into the uploader's own folder, so this also rules out other users' images.)
    if v_image_path is not null and not exists (
      select 1 from storage.objects
       where bucket_id = 'poll-images'
         and name = v_image_path
         and owner_id = v_uid::text
    ) then
      raise exception 'Option % uses an image you did not upload', v_position using errcode = '42501';
    end if;

    insert into public.poll_options (poll_id, position, label, image_path)
    values (v_poll_id, v_position, v_label, v_image_path);
  end loop;

  -- Two options with the same text (and no image to tell them apart) make no sense.
  if exists (
    select 1 from public.poll_options
     where poll_id = v_poll_id and label is not null and image_path is null
     group by lower(label) having count(*) > 1
  ) then
    raise exception 'Options must be different from each other' using errcode = '22023';
  end if;

  -- Neither does the same image twice.
  if exists (
    select 1 from public.poll_options
     where poll_id = v_poll_id and image_path is not null
     group by image_path having count(*) > 1
  ) then
    raise exception 'Each image can be used only once per poll' using errcode = '22023';
  end if;

  return v_poll_id;
end;
$$;

comment on function public.create_poll is 'Creates a poll with 2-4 options. Full (non-anonymous) accounts only, max 20/day. Images must be the caller''s own uploads.';
