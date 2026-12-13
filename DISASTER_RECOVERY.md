# Plano de recuperação de desastres (DRP): Portal MudaFlor

Última revisão: 13/12/2026. Revisar a cada 6 meses ou depois de qualquer incidente.

## 1. O que existe e onde fica

| Parte | Onde | O que guarda |
|---|---|---|
| Páginas do portal | GitHub Pages, repositório `nfcservices12/mudaflor-portal` | `index.html`, `acessos.html`, `cookies.html`, `js/`, `css/`, `vendor/` |
| Banco de dados e logins | Supabase, projeto `MudaFlor` (`zmgcznvmvdwtslqoxcrn`, São Paulo) | contas (auth), `membros`, `programacao`, `cargas`, `seguranca_log`, `ajustes`, `mfa_recuperacao` |
| Funções do servidor | Supabase Edge Functions | `ingest`, `usuarios`, `conta`, `saude` (código em `supabase/functions/`) |
| Origem dos dados | Sistema de pedidos no computador da MudaFlor | a programação é reenviada várias vezes por dia |
| Backups | GitHub Actions (90 dias) + repositório privado opcional + cópia mensal manual | banco inteiro, criptografado (AES-256) |

## 2. Metas

| Meta | Valor | Por quê |
|---|---|---|
| **RPO** (quanto dado pode ser perdido) | **24 horas** para contas e acessos; **minutos** para a programação | backup diário; a programação vem do sistema da MudaFlor e é reenviada |
| **RTO** (em quanto tempo volta) | **4 horas** para o portal inteiro; **10 minutos** para voltar uma versão das páginas | restaurar num projeto novo + religar as páginas |

## 3. Responsáveis e contatos

| Papel | Quem | Contato |
|---|---|---|
| Responsável técnico (aciona e executa este plano) | NFC Services | nfc.services12@gmail.com · WhatsApp: [preencher] |
| Responsável na MudaFlor (avisa os clientes, decide sobre comunicação) | Dono da MudaFlor | [nome] · [telefone] · [e-mail] |
| Suporte Supabase | Supabase | https://supabase.com/dashboard/support |
| Suporte GitHub | GitHub | https://support.github.com |

Alertas automáticos chegam no celular do responsável técnico (app ntfy, tópico em `NTFY_TOPICO`) e por e-mail do GitHub.

## 4. Passo a passo por tipo de problema

### A) Página nova com defeito (depois de uma publicação)
1. GitHub > repositório > **Actions** > **Publicar portal** > **Run workflow**.
2. Em **versao**, digite a versão anterior que funcionava (ex.: `versao/2026-12-05` ou o código do commit) > **Run**.
3. Em 2 a 3 minutos o portal volta. Confira em https://nfcservices12.github.io/mudaflor-portal/.
   (Exige Settings > Pages > Source = "GitHub Actions". Sem isso: no GitHub, abra o commit com defeito e use "Revert".)

### B) Problema com a verificação em 2 etapas (ninguém da equipe consegue entrar)
1. No Supabase > SQL Editor, rode: `update public.ajustes set valor = 'false' where chave = 'exigir_mfa_equipe';`
2. Isso desliga só a exigência para a equipe; contas que ativaram MFA continuam pedindo o código.
3. Pessoa perdeu o celular: ela usa um **código de recuperação** na tela de login, ou outra pessoa da equipe abre **Acessos > Editar > Redefinir verificação em 2 etapas**.
4. Depois de resolver, volte para `'true'`.

### C) Mudança no banco que deu errado
1. Primeiro tente a chave liga/desliga (item B).
2. Se precisar desfazer: rode no SQL Editor o arquivo de volta em `supabase/rollback/` da migração que deu problema.
3. Publique a versão anterior das páginas (item A).

### D) Projeto do Supabase pausado (plano grátis pausa depois de 7 dias sem uso)
1. Supabase > projeto MudaFlor > **Restore project**. Leva de 2 a 5 minutos.
2. O monitoramento (a cada 30 min) costuma evitar a pausa; se pausou, confira se o fluxo **Monitoramento** está ativo no GitHub (o GitHub desliga tarefas agendadas depois de 60 dias sem atividade no repositório).

### E) Banco perdido, apagado ou corrompido (restaurar o backup)
1. **Conter**: se suspeitar de invasão, siga o checklist da seção 5 antes.
2. Crie um projeto novo no Supabase (região São Paulo). Anote a senha do banco.
3. No projeto novo: **Connect > Session pooler**, copie o endereço. No GitHub: Settings > Secrets and variables > Actions > novo segredo `SUPABASE_DB_URL_DESTINO` com esse endereço.
4. GitHub > Actions > **Restaurar backup** > Run workflow > digite `RESTAURAR` (deixe o número em branco para usar o último backup). Leva cerca de 10 minutos.
5. Religar o portal ao projeto novo (pode pedir ao Claude):
   - trocar o endereço e a chave pública em `js/comum.js` (`CFG.url`, `CFG.key`), em `js/portal.js`/`js/cookies.js` se houver, e o `connect-src` das três páginas `.html`;
   - publicar de novo as funções de `supabase/functions/` e cadastrar os segredos (`INGEST_KEY`, `MONITOR_TOKEN`, `ORIGENS_PERMITIDAS`);
   - refazer as configurações de login do item "Deploy" em `SEGURANCA.md` (expiração de 15 min, senha mínima, etc.);
   - atualizar `SUPABASE_DB_URL` no GitHub e o endereço em `scripts/monitor.mjs`/no programa da MudaFlor.
6. Pedir ao sistema da MudaFlor um envio completo da programação (ou importar a planilha), para ficar em dia.
7. Testar: entrar com uma conta de equipe e uma de cliente, conferir a programação e o painel de Acessos.

### F) GitHub fora do ar ou conta do GitHub perdida
1. As páginas são arquivos simples: publique o conteúdo do último backup do repositório (clone mensal, seção 6) em outro serviço (Cloudflare Pages ou Netlify).
2. Atualize `ORIGENS_PERMITIDAS` nas funções com o endereço novo.

## 5. Checklist de incidente de segurança

Use quando houver alerta de invasão, vazamento de senha/chave, ou comportamento estranho.

**Comunicação**
- [ ] Avisar o dono da MudaFlor em até 2 horas, com o que se sabe até agora.
- [ ] Se dados pessoais de clientes podem ter vazado: avaliar com o dono a comunicação aos titulares e à ANPD (LGPD, art. 48), em prazo razoável (a ANPD orienta até 3 dias úteis).

**Contenção**
- [ ] Bloquear as contas suspeitas em **Acessos** (bloquear derruba as sessões abertas).
- [ ] Se for conta da equipe: redefinir a verificação em 2 etapas dela e trocar a senha.
- [ ] Encerrar todas as sessões: SQL Editor > `delete from auth.sessions;` (todo mundo entra de novo).
- [ ] Se o envio automático estiver sendo abusado: trocar `INGEST_KEY`.

**Troca de segredos** (todos, se houver dúvida)
- [ ] `INGEST_KEY` e `MONITOR_TOKEN` (Supabase > Edge Functions > Secrets; e no GitHub/programa da MudaFlor).
- [ ] Senha do banco (Supabase > Database > Settings) e `SUPABASE_DB_URL` no GitHub.
- [ ] Chave secreta do Supabase (Settings > API Keys: criar uma nova e apagar a antiga).
- [ ] `BACKUP_SENHA` (backups antigos continuam abrindo só com a senha antiga: guarde as duas).
- [ ] Senha e verificação em 2 etapas das contas do GitHub, Supabase e e-mail do responsável.

**Análise pós-incidente** (até 5 dias depois)
- [ ] Linha do tempo: Acessos > Segurança no portal, e Supabase > Logs (Auth e Edge Functions).
- [ ] O que falhou, o que funcionou, o que mudar. Registrar no fim deste arquivo.
- [ ] Ajustar alertas (`LIMITES_ALERTA`) se o alerta demorou ou não veio.

## 6. Rotina e simulações

| Quando | O quê | Como |
|---|---|---|
| Todo dia | Backup criptografado | automático (fluxo **Backup do banco**) |
| A cada 30 min | Saúde e alertas | automático (fluxo **Monitoramento**) |
| Todo dia 1º | Teste de restauração | automático (fluxo **Teste de restauração do backup**); se falhar, chega e-mail |
| Todo mês | 3ª cópia fora do GitHub | baixar o último backup (Actions > Backup do banco > artefato) e guardar no Google Drive da NFC Services; baixar o repositório (Code > Download ZIP) |
| A cada 6 meses | Simulação completa | executar o item E num projeto de teste, cronometrar e comparar com o RTO; revisar contatos |

## 7. Registro de incidentes e simulações

| Data | O que aconteceu | Tempo até voltar | O que mudou depois |
|---|---|---|---|
| 12/12/2026 | Projeto Supabase encontrado pausado por falta de uso; reativado | ~5 min | criado o monitoramento a cada 30 min |
