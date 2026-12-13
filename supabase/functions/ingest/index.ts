// Porta de entrada da programação: recebe a programação completa e substitui a anterior.
// Quem pode chamar:
//   1) o sistema da empresa, com o cabeçalho x-api-key = segredo INGEST_KEY (24+ caracteres);
//   2) um usuário da EQUIPE logado e com a verificação em 2 etapas feita (aal2).
// Clientes só consultam. O IP que errar 10 vezes em 15 minutos fica bloqueado por 15 minutos.
// Todo dado é validado aqui no servidor (Zod, lista do que é permitido).
import {
  cabecalhos, conectar, contar, CorpoGrande, igual, ipDe, lerCorpo, mfaOk, origemRecusada,
  quemChama, registrador, responder, segredoOpcional,
} from "../_shared/comum.ts";
import { Envio, lerCsv, Linha, MAX_LINHAS } from "./validacao.ts";

const INGEST_KEY = segredoOpcional("INGEST_KEY", 24); // sem chave forte: envio pelo sistema fica desligado
const MAX_BYTES = 20_000_000;

Deno.serve(async (req) => {
  const cors = cabecalhos(req, "POST, OPTIONS", "authorization, x-api-key, x-client-info, apikey, content-type");
  const out = (status: number, corpo: unknown) => responder(cors, status, corpo);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return out(405, { erro: "Use POST." });
  if (origemRecusada(req)) return out(403, { erro: "Origem não autorizada." });

  const db = conectar();
  const ip = ipDe(req);
  const log = registrador(db, ip);

  // bloqueio de força bruta: 10 recusas do mesmo IP em 15 minutos
  if (ip && (await contar(db, { eventos: ["envio_recusado"], minutos: 15, ip })) >= 10) {
    await log("ip_bloqueado", null, { motivo: "muitas tentativas", funcao: "ingest" });
    return out(429, { erro: "Muitas tentativas. Aguarde 15 minutos." });
  }

  const enviada = req.headers.get("x-api-key");
  let ok = !!INGEST_KEY && !!enviada && igual(enviada, INGEST_KEY);
  let origem = "erp", uid: string | null = null, motivo = enviada ? "chave errada" : "sem login";
  if (!ok && !enviada) {
    const quem = await quemChama(db, req);
    if (quem) {
      uid = quem.user.id;
      const { data: m } = await db.from("membros").select("papel").eq("user_id", uid).maybeSingle();
      if (m?.papel !== "equipe") motivo = "sem permissão";
      else if (!(await mfaOk(db, uid, quem.aal))) motivo = "sem verificação em 2 etapas";
      else { ok = true; origem = "planilha"; }
    }
  }
  if (!ok) {
    await log("envio_recusado", uid, { motivo, funcao: "ingest" });
    return out(uid ? 403 : 401, { erro: "Acesso não autorizado." });
  }

  let brutas: unknown[];
  try {
    const corpo = await lerCorpo(req, MAX_BYTES);
    if ((req.headers.get("content-type") || "").includes("json")) {
      const env = Envio.safeParse(JSON.parse(corpo));
      if (!env.success) return out(400, { erro: "Envio inválido: " + env.error.issues[0].message + "." });
      brutas = env.data.linhas;
      if (env.data.origem && origem === "erp") origem = env.data.origem;
    } else {
      brutas = lerCsv(corpo);
      if (!brutas.length) return out(400, { erro: "Nenhuma linha recebida." });
      if (brutas.length > MAX_LINHAS) return out(413, { erro: "Linhas demais em um envio." });
    }
  } catch (e) {
    if (e instanceof CorpoGrande) return out(413, { erro: "Envio grande demais." });
    return out(400, { erro: "Não consegui ler o corpo enviado." });
  }

  const limpas = [];
  for (let i = 0; i < brutas.length; i++) {
    const r = Linha.safeParse(brutas[i]);
    if (!r.success) {
      const p = r.error.issues[0];
      const campo = p.path.length ? String(p.path[0]) : "linha";
      return out(400, { erro: `Linha ${i + 1} inválida (${campo}: ${p.message}).` });
    }
    limpas.push(r.data);
  }

  const { data, error } = await db.rpc("substituir_programacao", { p_linhas: limpas, p_origem: origem });
  if (error) {
    console.error("substituir_programacao", error.code);
    await log("erro_servidor", uid, { funcao: "ingest", etapa: "gravar" });
    return out(500, { erro: "Não consegui gravar no banco. Tente de novo." });
  }
  await log("programacao_enviada", uid, { origem, linhas: data });
  return out(200, { ok: true, linhas: data });
});
