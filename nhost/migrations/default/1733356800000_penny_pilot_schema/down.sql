-- Reverse the Penny Pilot public schema. Leaves auth and storage alone.

drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_user();

drop trigger if exists user_app_state_touch on public.user_app_state;
drop function if exists public.touch_user_app_state();

drop table if exists public.user_app_state;
drop table if exists public.user_consents;
drop table if exists public.entitlements;
drop table if exists public.forecast_snapshots;
drop table if exists public.goals;
drop table if exists public.budget_lines;
drop table if exists public.budgets;
drop table if exists public.merchant_rules;
drop table if exists public.transactions;
drop table if exists public.subcategories;
drop table if exists public.categories;
drop table if exists public.bank_accounts;
drop table if exists public.plaid_items;
drop table if exists public.setup_preferences;
drop table if exists public.profiles;

drop type if exists public.consent_method;
drop type if exists public.consent_type;
drop type if exists public.entitlement_source;
drop type if exists public.forecast_visibility;
drop type if exists public.goal_status;
drop type if exists public.category_confidence;
drop type if exists public.category_kind;
drop type if exists public.transaction_kind;
drop type if exists public.account_kind;
drop type if exists public.sync_provider;
drop type if exists public.plan_tier;
