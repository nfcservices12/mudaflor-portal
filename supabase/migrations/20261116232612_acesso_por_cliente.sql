-- Migração já aplicada no Supabase (cópia versionada).
-- dois tipos de acesso: equipe (vê tudo) e cliente (vê só a própria programação)
alter table public.membros
  add column papel text not null default 'cliente' check (papel in ('equipe','cliente')),
  add column cliente_codigo text,
  add constraint membros_cliente_tem_codigo check (papel = 'equipe' or (cliente_codigo is not null and cliente_codigo <> ''));

drop policy programacao_leitura on public.programacao;
create policy programacao_leitura on public.programacao for select to authenticated
  using (exists (
    select 1 from public.membros m
    where m.user_id = (select auth.uid())
      and (m.papel = 'equipe' or m.cliente_codigo = programacao.cliente_codigo)
  ));
create index programacao_cliente_idx on public.programacao (cliente_codigo);
