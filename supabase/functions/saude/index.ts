// Saúde do portal (o "/health") e relatos do navegador.
// GET  /functions/v1/saude                 -> {"status":"ok"} se o banco responde (sem dados sensíveis)
// GET  com cabeçalho x-monitor-token        -> + resumo da última hora (para o monitoramento)
// POST {"tipo":"falha_login","email":...}   -> registra senha errada no portal
// POST {"tipo":"erro","mensagem":...}       -> registra erro de tela (rastreio de erros)
// Os relatos são limitados por IP e no total, para ninguém lotar o registro.
import { z } from "npm:zod@4.6.7";
import {
  cabecalhos, conectar, contar, CorpoGrande, EMAIL, igual, ipDe, lerCorpo, origemRecusada, registrador,
  responder, segredoOpcional, semControle,
} from "../_shared/comum.ts";

const MONITOR_TOKEN = segredoOpcional("MONITOR_TOKEN", 32); // sem ele, o resumo fica desligado
const VERSAO = "2026-12-13";

const Relato = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("falha_login"), email: z.string().max(254) }),
  z.object({
    tipo: z.literal("erro"),
    mensagem: z.string().max(400).transform((s) => semControle(s).slice(0, 200)),
    pagina: z.string().max(60).regex(/^[a-z0-9._-]*$/i).optional(),
  }),
]);

Deno.serve(async (req) => {
  const cors = cabecalhos(req, "GET, POST, OPTIONS", "authorization, x-client-info, apikey, content-type");
  const out = (status: number, corpo: unknown) => responder(cors, status, corpo);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (origemRecusada(req)) return out(403, { erro: "Origem não autorizada." });

  const db = conectar();
  const ip = ipDe(req);
  const log = registrador(db, ip);

  if (req.method === "GET") {
    const { error } = await db.from("ajustes").select("chave", { head: true, count: "exact" });
    if (error) return out(503, { status: "erro", banco: "sem resposta", versao: VERSAO });
    const base = { status: "ok", banco: "ok", versao: VERSAO, hora: new Date().toISOString() };
    const token = req.headers.get("x-monitor-token");
    if (!token) return out(200, base);
    if (!MONITOR_TOKEN || !igual(token, MONITOR_TOKEN)) {
      if (ip && (await contar(db, { eventos: ["monitor_negado"], minutos: 15, ip })) < 5) {
        await log("monitor_negado", null, {});
      }
      return out(401, { erro: "Token inválido." });
    }
    const { data: resumo } = await db.rpc("resumo_monitor", { p_minutos: 60 });
    return out(200, { ...base, resumo });
  }

  if (req.method !== "POST") return out(405, { erro: "Método não permitido" });
  if (!req.headers.get("origin")) return out(403, { erro: "Origem não autorizada." }); // relatos só do portal

  let r: z.infer<typeof Relato>;
  try {
    const p = Relato.safeParse(JSON.parse(await lerCorpo(req, 2_000)));
    if (!p.success) return out(400, { erro: "Relato inválido." });
    r = p.data;
  } catch (e) {
    return out(e instanceof CorpoGrande ? 413 : 400, { erro: "Relato inválido." });
  }

  const tipos = ["login_falhou", "erro_portal"];
  const porIp = ip ? await contar(db, { eventos: tipos, minutos: 15, ip }) : 0;
  const total = await contar(db, { eventos: tipos, minutos: 60 });
  if (porIp >= 30 || total >= 1000) return new Response(null, { status: 204, headers: cors }); // ignora em silêncio

  if (r.tipo === "falha_login") {
    const email = r.email.trim().toLowerCase();
    await log("login_falhou", null, { email: EMAIL.test(email) ? email : "(inválido)" });
  } else {
    await log("erro_portal", null, { mensagem: r.mensagem, pagina: r.pagina || "" });
  }
  return new Response(null, { status: 204, headers: cors });
});
