-- Optimistic concurrency for the plan snapshot.
-- updated_at stays the server clock. version increments on every update so a
-- device can write only when it still holds the version it read.

alter table public.user_app_state
  add column version bigint not null default 1;

create or replace function public.touch_user_app_state()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    -- Ignore any client-supplied version. The previous row's counter is the only input.
    new.version := old.version + 1;
  else
    new.version := 1;
  end if;
  return new;
end;
$$;
