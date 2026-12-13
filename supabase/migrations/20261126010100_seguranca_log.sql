-- Migração já aplicada no Supabase (cópia versionada).
create table public.seguranca_log (
  id bigint generated always as identity primary key,
  criado_em timestamptz not null default now(),
  evento text not null,
  user_id uuid,
  ip text,
  detalhe jsonb not null default '{}'::jsonb
);
create index seguranca_log_criado_idx on public.seguranca_log (criado_em desc);
create index seguranca_log_ip_idx on public.seguranca_log (ip, evento, criado_em desc);
alter table public.seguranca_log enable row level security;
revoke all on public.seguranca_log from anon, authenticated;
grant select on public.seguranca_log to authenticated;
create policy seguranca_log_equipe on public.seguranca_log for select to authenticated
  using (exists (select 1 from public.membros m where m.user_id = (select auth.uid()) and m.papel = 'equipe'));

-- registra a entrada de quem acabou de fazer login (só pode registrar a si mesmo)
create or replace function public.registrar_entrada()
returns void language plpgsql security definer set search_path = '' as $$
declare h json; v_ip text;
begin
  if auth.uid() is null then return; end if;
  begin h := current_setting('request.headers', true)::json; exception when others then h := null; end;
  v_ip := split_part(coalesce(h->>'x-forwarded-for', h->>'cf-connecting-ip', ''), ',', 1);
  -- no máximo um registro por pessoa a cada 10 minutos
  if exists (select 1 from public.seguranca_log where evento='entrada' and user_id=auth.uid() and criado_em > now() - interval '10 minutes') then return; end if;
  insert into public.seguranca_log(evento, user_id, ip, detalhe)
  values ('entrada', auth.uid(), nullif(trim(v_ip),''), jsonb_build_object('navegador', left(coalesce(h->>'user-agent',''),160)));
end $$;
revoke all on function public.registrar_entrada() from public, anon;
grant execute on function public.registrar_entrada() to authenticated;

-- limpeza: guarda 180 dias
create or replace function public.limpar_seguranca_log()
returns void language sql security definer set search_path = '' as $$
  delete from public.seguranca_log where criado_em < now() - interval '180 days';
$$;
revoke all on function public.limpar_seguranca_log() from public, anon, authenticated;
