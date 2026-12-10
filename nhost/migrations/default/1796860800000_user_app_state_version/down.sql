create or replace function public.touch_user_app_state()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

alter table public.user_app_state
  drop column if exists version;
