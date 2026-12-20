-- "Delete my poll": creators can delete their own polls, except ones a moderator removed.
-- A removed poll is the record behind a moderation decision (and a ban), so it stays.
-- Polls under review ('hidden') can be deleted: taking the content down is what reports want.
-- Deleting a poll also deletes its options, votes and reports (on delete cascade); the
-- moderation log has no foreign keys and keeps its entries. The poll's pictures stay in Storage
-- until the creator's app deletes them (allowed once no poll uses them).

drop policy "creators can delete their own polls" on public.polls;

create policy "creators can delete their own polls unless removed"
  on public.polls for delete
  to authenticated
  using (creator_id = (select auth.uid()) and status <> 'removed');
