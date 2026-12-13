-- Segurança: verificação em 2 etapas (MFA), registros feitos pelo próprio servidor,
-- códigos de recuperação, chaves liga/desliga e resumo para o monitoramento.
-- Volta atrás: supabase/rollback/20261213010000_seguranca_20_requisitos.down.sql

-- 1) Ajustes: chaves liga/desliga, para ativar ou desfazer sem publicar código novo
create table if not exists public.ajustes (
  chave text primary key,
  valor jsonb not null,
  atualizado_em timestamptz not null default now()
);
alter table public.ajustes enable row level security;
revoke all on public.ajustes from anon, authenticated;
insert into public.ajustes (chave, valor) values
  ('exigir_mfa_equipe', 'false'::jsonb),  -- vira true depois que o portal com MFA estiver no ar
  ('inatividade_min', '30'::jsonb)
on conflict (chave) do nothing;

-- 2) Regra da verificação em 2 etapas
--    Equipe: precisa ter MFA e estar com sessão aal2 (quando exigir_mfa_equipe = true).
--    Cliente: MFA é opcional; quem ativou passa a precisar dela.
--    Na dúvida (ajuste apagado), exige: falhar de forma segura.
create or replace function public.mfa_ok_para(p_user uuid, p_aal text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user is not null and (
    coalesce(p_aal, '') = 'aal2'
    or (
      not exists (select 1 from auth.mfa_factors f where f.user_id = p_user and f.status = 'verified')
      and not (
        coalesce((select a.valor::boolean from public.ajustes a where a.chave = 'exigir_mfa_equipe'), true)
        and exists (select 1 from public.membros m where m.user_id = p_user and m.papel = 'equipe')
      )
    )
  );
$$;
revoke all on function public.mfa_ok_para(uuid, text) from public, anon, authenticated;
grant execute on function public.mfa_ok_para(uuid, text) to service_role;

-- versão para as regras de acesso (RLS); fica fora da API, num esquema não exposto
create schema if not exists privado;
revoke all on schema privado from public, anon;
grant usage on schema privado to authenticated;
create or replace function privado.mfa_ok()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.mfa_ok_para(auth.uid(), auth.jwt() ->> 'aal');
$$;
revoke all on function privado.mfa_ok() from public, anon;
grant execute on function privado.mfa_ok() to authenticated;

-- regras restritivas: somam-se às que já existem (não basta ter papel, precisa da 2ª etapa)
drop policy if exists programacao_exige_mfa on public.programacao;
create policy programacao_exige_mfa on public.programacao as restrictive for select to authenticated
  using ((select privado.mfa_ok()));
drop policy if exists cargas_exige_mfa on public.cargas;
create policy cargas_exige_mfa on public.cargas as restrictive for select to authenticated
  using ((select privado.mfa_ok()));
drop policy if exists seguranca_log_exige_mfa on public.seguranca_log;
create policy seguranca_log_exige_mfa on public.seguranca_log as restrictive for select to authenticated
  using ((select privado.mfa_ok()));

-- o portal pergunta "o que falta para eu entrar?" (só devolve dados de quem pergunta)
create or replace function public.minha_seguranca()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'papel', (select m.papel from public.membros m where m.user_id = auth.uid()),
    'tem_mfa', exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified'),
    'mfa_exigido', coalesce((select a.valor::boolean from public.ajustes a where a.chave = 'exigir_mfa_equipe'), true)
                   and exists (select 1 from public.membros m where m.user_id = auth.uid() and m.papel = 'equipe'),
    'aal', coalesce(auth.jwt() ->> 'aal', 'aal1'),
    'inatividade_min', coalesce((select a.valor::int from public.ajustes a where a.chave = 'inatividade_min'), 30)
  )
  where auth.uid() is not null;
$$;
revoke all on function public.minha_seguranca() from public, anon;
grant execute on function public.minha_seguranca() to authenticated;

-- 3) Códigos de recuperação (para quem perder o celular). Guardados só com hash bcrypt.
create table if not exists public.mfa_recuperacao (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  hash text not null,
  criado_em timestamptz not null default now(),
  usado_em timestamptz
);
create index if not exists mfa_recuperacao_user_idx on public.mfa_recuperacao (user_id);
alter table public.mfa_recuperacao enable row level security;
revoke all on public.mfa_recuperacao from anon, authenticated;

create or replace function public.mfa_codigos_novos(p_user uuid)
returns text[] language plpgsql volatile security definer set search_path = '' as $$
declare
  alfabeto constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- 32 símbolos, sem 0/O/1/I
  codigos text[] := '{}';
  b bytea; c text; i int; j int;
begin
  if p_user is null then raise exception 'usuário obrigatório'; end if;
  delete from public.mfa_recuperacao where user_id = p_user;
  for i in 1..10 loop
    b := extensions.gen_random_bytes(12);
    c := '';
    for j in 0..11 loop
      c := c || substr(alfabeto, (get_byte(b, j) % 32) + 1, 1);
      if j in (3, 7) then c := c || '-'; end if;
    end loop;
    insert into public.mfa_recuperacao (user_id, hash) values (p_user, extensions.crypt(c, extensions.gen_salt('bf', 10)));
    codigos := codigos || c;
  end loop;
  return codigos;
end $$;

create or replace function public.mfa_codigo_usar(p_user uuid, p_codigo text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare v_id bigint; v text;
begin
  v := upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g'));
  if p_user is null or length(v) <> 12 then return false; end if;
  v := substr(v, 1, 4) || '-' || substr(v, 5, 4) || '-' || substr(v, 9, 4);
  select r.id into v_id from public.mfa_recuperacao r
   where r.user_id = p_user and r.usado_em is null and r.hash = extensions.crypt(v, r.hash)
   limit 1 for update;
  if v_id is null then return false; end if;
  update public.mfa_recuperacao set usado_em = now() where id = v_id;
  return true;
end $$;

create or replace function public.mfa_codigos_restantes(p_user uuid)
returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.mfa_recuperacao where user_id = p_user and usado_em is null;
$$;

create or replace function public.mfa_status_membros()
returns table (user_id uuid, tem_mfa boolean) language sql stable security definer set search_path = '' as $$
  select m.user_id, exists (select 1 from auth.mfa_factors f where f.user_id = m.user_id and f.status = 'verified')
  from public.membros m;
$$;

revoke all on function public.mfa_codigos_novos(uuid), public.mfa_codigo_usar(uuid, text),
  public.mfa_codigos_restantes(uuid), public.mfa_status_membros() from public, anon, authenticated;
grant execute on function public.mfa_codigos_novos(uuid), public.mfa_codigo_usar(uuid, text),
  public.mfa_codigos_restantes(uuid), public.mfa_status_membros() to service_role;

-- 4) Registros feitos pelo servidor: entrada, 2ª etapa, fim de sessão e mudanças de MFA.
--    Não dependem do navegador (antes a entrada era registrada pelo próprio portal).
create or replace function public.log_sessao()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    if tg_op = 'INSERT' then
      insert into public.seguranca_log (evento, user_id, ip, detalhe)
      values ('entrada', new.user_id, host(new.ip), jsonb_build_object('navegador', left(coalesce(new.user_agent, ''), 160)));
    elsif tg_op = 'UPDATE' and new.aal::text = 'aal2' and old.aal::text is distinct from 'aal2' then
      insert into public.seguranca_log (evento, user_id, ip, detalhe)
      values ('mfa_verificado', new.user_id, host(new.ip), '{}'::jsonb);
    elsif tg_op = 'DELETE' then
      insert into public.seguranca_log (evento, user_id, ip, detalhe)
      values ('sessao_encerrada', old.user_id, host(old.ip), '{}'::jsonb);
    end if;
  exception when others then
    null; -- o registro nunca pode impedir um login
  end;
  return null;
end $$;

create or replace function public.log_mfa()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    if tg_op = 'UPDATE' and new.status::text = 'verified' and old.status::text is distinct from 'verified' then
      insert into public.seguranca_log (evento, user_id, detalhe)
      values ('mfa_ativado', new.user_id, jsonb_build_object('tipo', new.factor_type::text));
    elsif tg_op = 'DELETE' and old.status::text = 'verified' then
      insert into public.seguranca_log (evento, user_id, detalhe)
      values ('mfa_removido', old.user_id, jsonb_build_object('tipo', old.factor_type::text));
      if not exists (select 1 from auth.mfa_factors f where f.user_id = old.user_id and f.status = 'verified' and f.id <> old.id) then
        delete from public.mfa_recuperacao where user_id = old.user_id;
      end if;
    end if;
  exception when others then
    null;
  end;
  return null;
end $$;

revoke all on function public.log_sessao(), public.log_mfa() from public, anon, authenticated;
grant execute on function public.log_sessao(), public.log_mfa() to supabase_auth_admin;

drop trigger if exists mf_log_sessao on auth.sessions;
create trigger mf_log_sessao after insert or delete or update of aal on auth.sessions
  for each row execute function public.log_sessao();
drop trigger if exists mf_log_mfa on auth.mfa_factors;
create trigger mf_log_mfa after update of status or delete on auth.mfa_factors
  for each row execute function public.log_mfa();

-- a entrada agora é registrada pelo servidor; a função antiga (chamada pelo navegador) sai
drop function if exists public.registrar_entrada();

-- 5) Resumo para o monitoramento (só a função de saúde, com chave própria, lê isto)
create or replace function public.resumo_monitor(p_minutos int default 60)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'janela_min', p_minutos,
    'eventos', coalesce((
      select jsonb_object_agg(x.evento, x.n) from (
        select l.evento, count(*) as n from public.seguranca_log l
        where l.criado_em > now() - make_interval(mins => greatest(1, least(p_minutos, 1440)))
        group by l.evento) x), '{}'::jsonb),
    'horas_sem_carga', (select round((extract(epoch from now() - max(c.criado_em)) / 3600.0)::numeric, 1) from public.cargas c),
    'acessos', (select count(*) from public.membros)
  );
$$;
revoke all on function public.resumo_monitor(int) from public, anon, authenticated;
grant execute on function public.resumo_monitor(int) to service_role;

-- 6) Limpeza diária dos registros (guarda 180 dias), sem depender de sorteio nas funções
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('mf-limpar-log', '17 7 * * *', 'select public.limpar_seguranca_log()');
