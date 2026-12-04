-- Cloud saves used to send updated_at from the phone. A fast clock could always
-- win the "newer copy" check. The database clock is the only stamp that counts.

create or replace function public.touch_user_app_state()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists user_app_state_touch on public.user_app_state;

create trigger user_app_state_touch
before insert or update on public.user_app_state
for each row
execute function public.touch_user_app_state();
