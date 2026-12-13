-- Derruba todas as sessões de uma pessoa (senha trocada, acesso bloqueado, MFA redefinido).
-- Apagar a sessão invalida o refresh token na hora; o token de acesso já emitido
-- para de valer quando expira (por isso o tempo de expiração deve ser curto).
create or replace function public.encerrar_sessoes(p_user uuid)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  delete from auth.sessions where user_id = p_user;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.encerrar_sessoes(uuid) from public, anon, authenticated;
grant execute on function public.encerrar_sessoes(uuid) to service_role;
