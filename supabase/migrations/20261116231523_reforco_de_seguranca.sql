-- Migração já aplicada no Supabase (cópia versionada).
-- visitantes sem login não têm nenhum acesso às tabelas; usuários logados só leem
revoke all on public.membros, public.programacao, public.cargas from anon;
revoke insert, update, delete, truncate, references, trigger on public.membros, public.programacao, public.cargas from authenticated;
-- tabelas criadas no futuro também não ficam abertas a visitantes
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke execute on functions from anon, public;
