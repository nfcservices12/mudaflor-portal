-- VOLTA ATRÁS da migração 20261213010000_seguranca_20_requisitos.
-- Use só se a migração causar problema. Antes, prefira desligar a exigência de MFA:
--   update public.ajustes set valor = 'false' where chave = 'exigir_mfa_equipe';
-- Depois de rodar este arquivo, publique de novo a versão anterior do portal (branch versao/2026-12-05).

select cron.unschedule('mf-limpar-log') where exists (select 1 from cron.job where jobname = 'mf-limpar-log');

drop trigger if exists mf_log_sessao on auth.sessions;
drop trigger if exists mf_log_mfa on auth.mfa_factors;
drop function if exists public.log_sessao();
drop function if exists public.log_mfa();

drop policy if exists programacao_exige_mfa on public.programacao;
drop policy if exists cargas_exige_mfa on public.cargas;
drop policy if exists seguranca_log_exige_mfa on public.seguranca_log;

drop function if exists privado.mfa_ok();
drop schema if exists privado;
drop function if exists public.minha_seguranca();
drop function if exists public.resumo_monitor(int);
drop function if exists public.mfa_status_membros();
drop function if exists public.mfa_codigos_restantes(uuid);
drop function if exists public.mfa_codigo_usar(uuid, text);
drop function if exists public.mfa_codigos_novos(uuid);
drop function if exists public.mfa_ok_para(uuid, text);
drop table if exists public.mfa_recuperacao;
drop table if exists public.ajustes;

-- recria a função antiga que o portal anterior chamava ao entrar
create or replace function public.registrar_entrada()
returns void language plpgsql security definer set search_path = '' as $$
declare h json; v_ip text;
begin
  if auth.uid() is null then return; end if;
  begin h := current_setting('request.headers', true)::json; exception when others then h := null; end;
  v_ip := split_part(coalesce(h->>'x-forwarded-for', h->>'cf-connecting-ip', ''), ',', 1);
  if exists (select 1 from public.seguranca_log where evento='entrada' and user_id=auth.uid() and criado_em > now() - interval '10 minutes') then return; end if;
  insert into public.seguranca_log(evento, user_id, ip, detalhe)
  values ('entrada', auth.uid(), nullif(trim(v_ip),''), jsonb_build_object('navegador', left(coalesce(h->>'user-agent',''),160)));
end $$;
revoke all on function public.registrar_entrada() from public, anon;
grant execute on function public.registrar_entrada() to authenticated;
