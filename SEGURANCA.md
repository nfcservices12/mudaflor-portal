# Segurança do Portal MudaFlor

Revisão: 13/12/2026. Nenhum sistema é 100% seguro: este código passou por testes automáticos,
mas deve ter revisão humana e um teste de invasão antes de receber dados reais de clientes.

**Arquitetura:** páginas estáticas no GitHub Pages → Supabase (login, banco Postgres com RLS,
Edge Functions). Não há servidor próprio. O sistema de pedidos da MudaFlor envia a programação
para a função `ingest` com uma chave.

## Checklist dos 20 requisitos

Legenda: ✅ implementado no código · ⚙️ precisa de configuração (onde e o quê) · ❌ não implementado (motivo)

### Grupo 1: Proteção de dados e comunicação

| # | Requisito | Situação |
|---|---|---|
| 1 | HTTPS / HSTS | ✅ CSP `upgrade-insecure-requests` nas 3 páginas; Supabase só aceita HTTPS. ✅ `github.io` já está na lista HSTS dos navegadores. ⚙️ GitHub > Settings > Pages > **Enforce HTTPS** marcado. ⚙️ No domínio próprio (mudaflor.com.br), o GitHub Pages **não envia HSTS**: colocar o domínio na Cloudflare e ligar HSTS lá. Flag `Secure` de cookie: não se aplica (o portal não usa cookies). |
| 2 | Senhas com hash | ✅ Supabase Auth guarda com bcrypt e salt por usuário; o portal nunca guarda, registra ou devolve senha. ✅ Senha mínima de 10 com letras e números ao criar/trocar acesso (`supabase/functions/usuarios/index.ts`, `senha`). ⚙️ Supabase > Authentication > Providers > Email: **Minimum password length = 10** e **Password requirements = letters and digits** (hoje está 6, vale para troca feita direto pela API). Proteção contra senhas vazadas (HaveIBeenPwned) só no plano Pro. |
| 3 | Criptografia de dados sensíveis | ✅ Coleta mínima (LGPD): nome, código do cliente, e-mail, programação; nada de CPF, saúde ou cartão. ✅ Disco do Supabase criptografado (AES-256) pelo provedor. ✅ Backups criptografados com AES-256 e senha separada (`BACKUP_SENHA`, só no GitHub Secrets). Criptografia por coluna: não aplicável (não há dado sensível). |
| 4 | Segredos fora do código | ✅ `.env.example` sem valores, `.env` no `.gitignore`. ✅ Funções não iniciam sem `SUPABASE_URL`/chave de serviço (`_shared/comum.ts`, `segredo`); chave do sistema e token do monitor fracos ou ausentes desligam o recurso (falha segura). ✅ Busca automática de segredos no código e no histórico (gitleaks, `.github/workflows/seguranca.yml`). A chave `sb_publishable_` no site é pública por natureza. |

### Grupo 2: Autenticação e acesso

| # | Requisito | Situação |
|---|---|---|
| 5 | MFA | ✅ Verificação em 2 etapas por app autenticador (TOTP): `js/comum.js` (`telaCadastro`, `telaCodigo`). ✅ **Obrigatória para a equipe**, opcional para clientes (quem ativa passa a precisar). ✅ Exigida no servidor, não só na tela: regras restritivas no banco (`privado.mfa_ok`, migração `20261213010000`) e nas funções (`mfaOk`). ✅ 10 códigos de recuperação de uso único, guardados com bcrypt (`mfa_codigos_novos`), e a equipe pode redefinir a 2ª etapa de alguém. Chave liga/desliga: `ajustes.exigir_mfa_equipe`. ❌ Passkeys: o Supabase ainda não oferece passkey como 2º fator de forma estável; reavaliar em 2027. |
| 6 | Controle de acesso (RBAC) | ✅ RLS em todas as tabelas, negando por padrão; cliente só lê a programação do próprio código (prevenção de IDOR); equipe vê tudo. ✅ Funções conferem papel e 2ª etapa no servidor em toda chamada. Testado com cenários de cliente, equipe sem/com 2ª etapa e visitante. |
| 7 | Menor privilégio | ✅ Visitante (anon) sem acesso a tabela nenhuma; usuário logado só lê. ✅ Funções do banco com `search_path` vazio e execução só para quem precisa; regra de MFA num esquema fora da API. ✅ `INGEST_KEY` só envia programação; `MONITOR_TOKEN` só lê contagens. ⚠️ As funções usam a chave de serviço (necessário para criar usuários). ⚠️ O backup usa o usuário `postgres` (ver riscos). |
| 8 | Expiração de sessão | ✅ Sai sozinho após **30 min sem uso** (`js/comum.js`, ajustável em `ajustes.inatividade_min`). ✅ "Sair" encerra a sessão **no servidor**. ✅ Renovação com refresh token rotativo (Supabase). ✅ Sessão nova a cada login; trocar senha, bloquear ou redefinir MFA derruba as sessões da pessoa (`encerrar_sessoes`). ✅ Botão "Sair em todos os aparelhos" (Conta). ⚙️ Supabase > Project Settings > JWT Keys: **Access token expiry = 900** (15 min; hoje 3600). Cookies HttpOnly/SameSite e CSRF: não se aplicam, porque o portal não usa cookies (o token vai no cabeçalho `Authorization`); ver riscos. |

### Grupo 3: Defesa contra ataques

| # | Requisito | Situação |
|---|---|---|
| 9 | Rate limit | ✅ Login: limite do Supabase por IP + trava progressiva no navegador. ✅ Código do app: limite do Supabase. ✅ Códigos de recuperação: 5 erros/15 min por pessoa e 10 por IP → 429. ✅ Envio de programação: 10 recusas/15 min por IP → bloqueio de 15 min (429). ✅ Relatos de erro/senha errada: 30/15 min por IP. ✅ Criar acessos: 30/hora. ⚙️ Supabase > Authentication > Rate Limits: conferir login e verificação de código. ❌ Leituras pela API REST não têm limite próprio no plano grátis (ver riscos). |
| 10 | Validação de entradas | ✅ Zod em todas as funções, com lista do que é permitido (campos desconhecidos são descartados), tipos, tamanhos e faixas (`ingest/validacao.ts`, testes em `supabase/testes/`). ✅ Tamanho real do corpo limitado (`lerCorpo`). ✅ Planilha é lida no navegador e não é guardada como arquivo; o servidor revalida cada linha. |
| 11 | Sanitização e cabeçalhos | ✅ Tudo que vem do banco passa por `esc()` antes de ir para a tela; janelas novas usam `textContent`. ✅ CSP restritiva **sem `unsafe-inline` nem `unsafe-eval` para scripts** (todos os scripts em `js/`), `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, `Referrer-Policy: no-referrer`; proteção contra ser aberto dentro de outro site (frame-busting). ✅ `nosniff` e `no-store` nas funções. ⚙️ `X-Frame-Options`/`frame-ancestors` e `nosniff` nas páginas exigem cabeçalho HTTP, que o GitHub Pages não deixa configurar: no domínio próprio, criar regra de cabeçalhos na Cloudflare. ⚠️ Estilos ainda usam `unsafe-inline` (risco baixo). |
| 12 | SQL Injection | ✅ Só consultas parametrizadas (supabase-js/PostgREST); funções SQL sem SQL dinâmico (`jsonb_to_recordset`). |
| 13 | CORS | ✅ Lista explícita de origens nas funções (`_shared/comum.ts`, `ORIGENS`, ajustável por `ORIGENS_PERMITIDAS`); origem desconhecida recebe 403. ⚠️ A API do Supabase (REST/Auth) responde a qualquer origem; isso não é configurável, mas sem cookie nenhum site consegue usar a sessão de outra pessoa. |
| 14 | Dependências | ✅ Versões fixas: supabase-js 2.120.0, zod 4.6.7, SheetJS 0.20.3 (baixada do site oficial, servida pelo próprio portal com hash SRI; a 0.18.5 do CDN tinha 2 falhas conhecidas), ações do GitHub fixadas por commit. ✅ Dependabot (`.github/dependabot.yml`) e auditoria semanal contra a base OSV (`scripts/auditar-dependencias.mjs`). Para atualizar a SheetJS: trocar `vendor/xlsx.versao`. |

### Grupo 4: Detecção e visibilidade

| # | Requisito | Situação |
|---|---|---|
| 15 | Logs de segurança | ✅ Tabela `seguranca_log` (JSON), 180 dias, com data/hora, usuário, IP e ação: entrada, 2ª etapa, fim de sessão (gatilhos no próprio servidor de login), senha errada, mudanças de acesso/senha/bloqueio/MFA, códigos de recuperação, acessos negados, envios recusados, IP bloqueado, erros de servidor e de tela. Nunca grava senha, token ou código. Mensagens de erro ao usuário são genéricas. Visível em **Acessos > Segurança**. ⚠️ Senha errada é relatada pelo navegador; ataques direto na API aparecem só no log de Auth do Supabase. |
| 16 | Monitoramento | ✅ Endpoint de saúde: `GET https://zmgcznvmvdwtslqoxcrn.supabase.co/functions/v1/saude` (só `status`, sem dados). ✅ Rastreio de erros de tela e de servidor no registro de segurança. ✅ Conferência a cada 30 min (`.github/workflows/monitor.yml`). Sentry/Grafana: não usados (custo e mais um terceiro com dados); os logs do Supabase ficam no painel. |
| 17 | Alertas | ✅ `scripts/monitor.mjs`: portal fora do ar; ≥10 senhas erradas/h; ≥5 envios recusados/h; qualquer IP bloqueado; ≥3 acessos negados/h; ≥3 erros 5xx/h; ≥20 erros de tela/h; ≥60 entradas/h (uso anormal); MFA desligada ou redefinida; programação parada (opcional). **Quem:** responsável técnico da NFC Services. **Canais:** app ntfy no celular, webhook (Discord/Slack/Google Chat) e e-mail do GitHub. ⚙️ cadastrar os segredos (ver Deploy). |

### Grupo 5: Resiliência e recuperação

| # | Requisito | Situação |
|---|---|---|
| 18 | Backup automático | ✅ Diário, criptografado (AES-256), banco inteiro incluindo logins (`.github/workflows/backup.yml`); guardado 90 dias. 3-2-1: banco + GitHub + repositório privado opcional + cópia mensal no Drive. ✅ Teste de restauração automático todo dia 1º (`teste-restauracao.yml`) e restauração pelo celular (`restaurar.yml`). ⚙️ segredos `SUPABASE_DB_URL` e `BACKUP_SENHA`. |
| 19 | Rollback | ✅ Git; migrações versionadas em `supabase/migrations/` com script de volta em `supabase/rollback/`; chave liga/desliga (`ajustes`). ✅ Publicação com escolha de versão (`publicar.yml`); versão anterior marcada no branch `versao/2026-12-05`. ⚙️ Settings > Pages > Source = **GitHub Actions**. **Comando de rollback:** Actions > Publicar portal > Run workflow > versao = `versao/2026-12-05`. |
| 20 | Plano de recuperação | ✅ `DISASTER_RECOVERY.md`: RTO 4 h, RPO 24 h (minutos para a programação), responsáveis, passo a passo, checklist de incidente e simulações. |

## Riscos residuais (revisar manualmente)

1. **Cadastro público ligado no Supabase.** Hoje qualquer pessoa com a chave pública consegue pedir uma conta (precisa confirmar o e-mail). Ela não vê nada (não está em `membros`), mas pode gerar contas lixo e e-mails. **Desligar:** Authentication > Sign In / Providers > **Allow new users to sign up = off**.
2. **Token no navegador (localStorage).** Sem cookie HttpOnly, um script malicioso na página poderia ler o token. Mitigação: CSP sem script inline, sem bibliotecas de CDN, token de 15 min e saída por inatividade.
3. **Leituras da API sem limite próprio** no plano grátis. Os dados são filtrados por RLS, mas um usuário logado pode fazer muitas leituras. Plano Pro/Cloudflare na frente reduz isso.
4. **Cabeçalhos HTTP das páginas** (HSTS no domínio próprio, `frame-ancestors`, `nosniff`) dependem de colocar o domínio na Cloudflare.
5. **Backup com o usuário `postgres`.** O segredo `SUPABASE_DB_URL` dá acesso total ao banco: só no GitHub Secrets, nunca em mensagem. Se vazar, trocar a senha do banco.
6. **Repositório público.** O código fica visível (a segurança não depende de esconder código), e os registros das tarefas do GitHub também: por isso o monitor não escreve detalhes no log.
7. **GitHub desliga tarefas agendadas** após 60 dias sem commits no repositório: se isso acontecer, o GitHub avisa por e-mail; reative em Actions.
8. **Plano grátis do Supabase** pausa o projeto após 7 dias sem uso e não tem backup diário próprio; o monitoramento e o backup do GitHub cobrem isso, mas o plano Pro é recomendado quando entrarem dados reais.
9. **Programa do computador da MudaFlor** (ainda não feito): vai guardar a `INGEST_KEY`; deve ficar em conta do Windows com senha e a chave num arquivo `.env` protegido.
10. **Revisão humana e teste de invasão** antes de entrar em produção com clientes reais.

## Deploy seguro (passo a passo)

1. **GitHub Pages:** Settings > Pages > Source = **GitHub Actions**; marcar **Enforce HTTPS**.
2. **Supabase > Authentication:**
   - Sign In / Providers: **Allow new users to sign up = off**.
   - Email: senha mínima **10**, exigir **letras e números**.
   - Rate Limits: conferir login e verificação (padrões são razoáveis).
   - Multi-Factor: **TOTP** habilitado (já vem).
3. **Supabase > Project Settings > JWT Keys:** Access token expiry = **900** segundos.
4. **Supabase > Edge Functions > Secrets:** `MONITOR_TOKEN` (32+ caracteres). `INGEST_KEY` quando o programa da MudaFlor estiver pronto.
5. **GitHub > Settings > Secrets and variables > Actions > Secrets:**
   `MONITOR_TOKEN` (o mesmo do Supabase), `SUPABASE_DB_URL` (Supabase > Connect > **Session pooler**), `BACKUP_SENHA` (20+ caracteres; guarde também no seu gerenciador de senhas), `NTFY_TOPICO` (um nome difícil de adivinhar; instale o app **ntfy** no celular e assine esse tópico). Opcionais: `ALERTA_WEBHOOK_URL`, `BACKUP_REPO` + `BACKUP_REPO_TOKEN` (repositório **privado** + token fine-grained só com Contents: write nele).
6. **Rodar uma vez:** Actions > **Backup do banco** > Run workflow; depois **Teste de restauração do backup**.
7. **Domínio próprio (mudaflor.com.br):** apontar no GitHub Pages, ligar na Cloudflare HSTS e uma regra de cabeçalhos (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: frame-ancestors 'none'`).
8. **Antes dos dados reais:** revisar este arquivo, fazer um teste de invasão e trocar a conta de teste da equipe pela do dono.

## Como desligar a 2ª etapa obrigatória numa emergência

Supabase > SQL Editor: `update public.ajustes set valor = 'false' where chave = 'exigir_mfa_equipe';`
(para religar, `'true'`). Detalhes em `DISASTER_RECOVERY.md`, item B.
