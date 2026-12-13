// Monitoramento do portal MudaFlor (roda no GitHub Actions a cada 30 minutos).
// Confere se o portal responde e, com o MONITOR_TOKEN, lê o resumo da última hora.
// Se algo passar do limite, avisa no celular (ntfy) e/ou num webhook (Discord, Slack, Google Chat)
// e termina com erro, o que também faz o GitHub mandar e-mail.
// O registro do GitHub é público neste repositório: aqui só sai "houve alerta", sem detalhes.
//
// Variáveis (Settings > Secrets and variables > Actions):
//   segredos: MONITOR_TOKEN, NTFY_TOPICO (opcional), ALERTA_WEBHOOK_URL (opcional)
//   variáveis: HORAS_SEM_CARGA (opcional; ex.: 6 depois que o sistema da empresa enviar sozinho)
//              LIMITES_ALERTA (opcional; JSON para trocar limites, ex.: {"login_falhou":20})

const URL_SAUDE = process.env.SAUDE_URL || "https://zmgcznvmvdwtslqoxcrn.supabase.co/functions/v1/saude";
const TOKEN = process.env.MONITOR_TOKEN || "";

// quantos eventos na última hora disparam alerta
const LIMITES = {
  login_falhou: 10,             // muitas senhas erradas
  envio_recusado: 5,            // tentativas de mandar programação sem permissão
  ip_bloqueado: 1,              // alguém foi bloqueado por excesso de tentativas
  gestao_negada: 3,             // acessos negados na gestão de acessos
  codigo_recuperacao_falhou: 3, // códigos de recuperação errados
  monitor_negado: 3,            // alguém tentando ler o monitoramento
  erro_servidor: 3,             // picos de erro 5xx nas funções
  erro_portal: 20,              // erros de tela
  entrada: 60,                  // uso anormal: entradas demais numa hora
  mfa_removido: 1,              // verificação em 2 etapas desligada (aviso)
  mfa_resetado: 1,              // verificação em 2 etapas redefinida (aviso)
};
try { Object.assign(LIMITES, JSON.parse(process.env.LIMITES_ALERTA || "{}")); } catch { console.log("LIMITES_ALERTA inválido; usando os padrões."); }
const HORAS_SEM_CARGA = Number(process.env.HORAS_SEM_CARGA || 0);

const NOMES = {
  login_falhou: "senhas erradas no login", envio_recusado: "envios de programação recusados", ip_bloqueado: "endereços bloqueados",
  gestao_negada: "acessos negados na gestão", codigo_recuperacao_falhou: "códigos de recuperação errados",
  monitor_negado: "tentativas de ler o monitoramento", erro_servidor: "erros no servidor", erro_portal: "erros de tela",
  entrada: "entradas no portal", mfa_removido: "verificações em 2 etapas desligadas", mfa_resetado: "verificações em 2 etapas redefinidas",
};

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

async function consultar() {
  let ultimoErro = "";
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    try {
      const r = await fetch(URL_SAUDE, { headers: TOKEN ? { "x-monitor-token": TOKEN } : {}, signal: AbortSignal.timeout(20000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.status === "ok") return j;
      ultimoErro = r.status === 401 ? "token do monitoramento recusado (confira MONITOR_TOKEN)" : `resposta ${r.status}`;
      if (r.status === 401) break;
    } catch (e) {
      ultimoErro = "sem resposta";
    }
    await espera(20000); // evita alarme por uma falha passageira
  }
  return { erro: ultimoErro };
}

async function avisar(titulo, texto) {
  const envios = [];
  if (process.env.NTFY_TOPICO) {
    envios.push(fetch("https://ntfy.sh/" + encodeURIComponent(process.env.NTFY_TOPICO), {
      method: "POST", body: texto, headers: { Title: titulo, Priority: "high", Tags: "warning" },
    }).then((r) => console.log("ntfy:", r.status)));
  }
  if (process.env.ALERTA_WEBHOOK_URL) {
    envios.push(fetch(process.env.ALERTA_WEBHOOK_URL, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: `${titulo}\n${texto}`, content: `**${titulo}**\n${texto}` }),
    }).then((r) => console.log("webhook:", r.status)));
  }
  if (!envios.length) console.log("Nenhum canal configurado (NTFY_TOPICO ou ALERTA_WEBHOOK_URL). Só o e-mail do GitHub vai avisar.");
  await Promise.allSettled(envios);
}

const j = await consultar();
const alertas = [];
if (j.erro) alertas.push(`Portal sem resposta: ${j.erro}.`);
else if (!j.resumo) {
  if (!TOKEN) console.log("Sem MONITOR_TOKEN: só conferi se o portal está no ar.");
} else {
  const ev = j.resumo.eventos || {};
  for (const [evento, limite] of Object.entries(LIMITES)) {
    const n = ev[evento] || 0;
    if (limite > 0 && n >= limite) alertas.push(`${n} ${NOMES[evento] || evento} na última hora.`);
  }
  const h = j.resumo.horas_sem_carga;
  if (HORAS_SEM_CARGA > 0 && (h == null || h > HORAS_SEM_CARGA)) {
    alertas.push(h == null ? "Nenhuma programação recebida ainda." : `Programação sem atualizar há ${h} horas.`);
  }
}

if (!alertas.length) {
  console.log("Tudo certo:", new Date().toISOString());
} else {
  const texto = alertas.join("\n") + "\nDetalhes: portal > Acessos > Segurança.";
  await avisar("MudaFlor: alerta de segurança", texto);
  console.log("ALERTA enviado aos canais configurados (detalhes fora do registro público).");
  process.exitCode = 1;
}
