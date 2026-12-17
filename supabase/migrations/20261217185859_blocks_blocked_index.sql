-- ThisOrThis: index blocks by the blocked person.
--
-- When an account is deleted, Postgres removes the blocks that point at it (on delete cascade),
-- which means looking blocks up by blocked_id. The primary key (blocker_id, blocked_id) can't
-- serve that lookup, so without this index it would scan the whole table.
-- (Flagged by the Supabase advisor as an unindexed foreign key.)

create index blocks_blocked_idx on public.blocks (blocked_id);
