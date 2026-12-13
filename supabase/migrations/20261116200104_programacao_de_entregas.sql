-- Migração já aplicada no Supabase (cópia versionada para histórico e rollback).
create table public.membros (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nome text,
  criado_em timestamptz not null default now()
);
create table public.programacao (
  id bigint generated always as identity primary key,
  cliente_codigo text not null default '',
  cliente_nome text not null,
  tipo_pedido text not null default '',
  bloco int not null default 1,
  com_raiz text, finalidade text, dia_semana text, periodo text,
  variedade_codigo text not null default '',
  variedade_nome text not null,
  ano int not null check (ano between 2000 and 2100),
  semana int not null check (semana between 1 and 53),
  quantidade int not null check (quantidade >= 0)
);
create table public.cargas (
  id bigint generated always as identity primary key,
  criado_em timestamptz not null default now(),
  origem text not null,
  linhas int not null
);
alter table public.membros enable row level security;
alter table public.programacao enable row level security;
alter table public.cargas enable row level security;
create policy membros_proprio on public.membros for select to authenticated using (user_id = (select auth.uid()));
create policy programacao_leitura on public.programacao for select to authenticated
  using ((select auth.uid()) in (select user_id from public.membros));
create policy cargas_leitura on public.cargas for select to authenticated
  using ((select auth.uid()) in (select user_id from public.membros));

create function public.substituir_programacao(p_linhas jsonb, p_origem text) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from public.programacao where true;
  insert into public.programacao (cliente_codigo, cliente_nome, tipo_pedido, bloco, com_raiz, finalidade, dia_semana, periodo, variedade_codigo, variedade_nome, ano, semana, quantidade)
  select coalesce(x.cliente_codigo,''), x.cliente_nome, coalesce(x.tipo_pedido,''), coalesce(x.bloco,1), x.com_raiz, x.finalidade, x.dia_semana, x.periodo,
         coalesce(x.variedade_codigo,''), x.variedade_nome, x.ano, x.semana, x.quantidade
  from jsonb_to_recordset(p_linhas) as x(cliente_codigo text, cliente_nome text, tipo_pedido text, bloco int, com_raiz text, finalidade text, dia_semana text, periodo text,
         variedade_codigo text, variedade_nome text, ano int, semana int, quantidade int);
  get diagnostics n = row_count;
  insert into public.cargas (origem, linhas) values (left(coalesce(p_origem,'api'),40), n);
  return n;
end $$;
revoke execute on function public.substituir_programacao(jsonb, text) from public, anon, authenticated;
grant execute on function public.substituir_programacao(jsonb, text) to service_role;
