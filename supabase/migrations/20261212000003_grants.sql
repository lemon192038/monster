-- Hosted Supabase grants new public tables to anon/authenticated by default: keep these server-only.
revoke all on public.rate_limits, public.content_imports from anon, authenticated;
grant all on public.rate_limits, public.content_imports to service_role;
-- also make future tables private by default
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated, public;
