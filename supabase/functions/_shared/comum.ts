// Utilidades comuns às funções do portal MudaFlor (segurança, CORS, registro, limites).
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";

export type Db = SupabaseClient;

// Segredo obrigatório: se faltar, a função falha ao iniciar (melhor parar do que rodar insegura).
export function segredo(nome: string, minimo = 1): string {
  const v = Deno.env.get(nome);
  if (!v || v.length < minimo) throw new Error(`Segredo obrigatório ausente ou fraco: ${nome}`);
  return v;
}

// Segredo opcional: se faltar ou for fraco, o recurso que depende dele fica desligado.
export function segredoOpcional(nome: string, minimo: number): string | null {
  const v = Deno.env.get(nome);
  return v && v.length >= minimo ? v : null;
}

const URL_SB = segredo("SUPABASE_URL");
const CHAVE_SERVICO = segredo("SUPABASE_SERVICE_ROLE_KEY");

// Origens que podem chamar as funções pelo navegador (lista explícita, nunca "*").
// Pode ser trocada sem mexer no código pelo segredo ORIGENS_PERMITIDAS (separadas por vírgula).
const PADRAO = ["https://nfcservices12.github.io", "https://mudaflor.com.br", "https://www.mudaflor.com.br"];
const CONFIG = (Deno.env.get("ORIGENS_PERMITIDAS") || "").split(",").map((s) => s.trim())
  .filter((s) => /^https:\/\/[a-z0-9.-]+(:\d{2,5})?$/i.test(s));
export const ORIGENS = CONFIG.length ? CONFIG : PADRAO;

export function cabecalhos(req: Request, metodos = "POST, OPTIONS",
  permitidos = "authorization, x-client-info, apikey, content-type"): Record<string, string> {
  const o = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGENS.includes(o) ? o : ORIGENS[0],
    "Vary": "Origin",
    "Access-Control-Allow-Headers": permitidos,
    "Access-Control-Allow-Methods": metodos,
    "Access-Control-Max-Age": "600",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  };
}

// Pedido vindo de um navegador em site não autorizado: recusa logo.
// (Chamadas de servidor, como o sistema da empresa e o monitoramento, não mandam Origin.)
export const origemRecusada = (req: Request) => {
  const o = req.headers.get("origin");
  return !!o && !ORIGENS.includes(o);
};

export const responder = (cors: Record<string, string>, status: number, corpo: unknown) =>
  new Response(corpo === null ? null : JSON.stringify(corpo), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });

// Comparação em tempo constante, para a chave não vazar pelo tempo de resposta.
export function igual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}

export const ipDe = (req: Request): string | null =>
  (req.headers.get("x-forwarded-for") || req.headers.get("cf-connecting-ip") || "")
    .split(",")[0].trim().slice(0, 64) || null;

export class CorpoGrande extends Error {}

// Lê o corpo com limite real de tamanho (não confia só no Content-Length).
export async function lerCorpo(req: Request, maximo: number): Promise<string> {
  if (Number(req.headers.get("content-length") || 0) > maximo) throw new CorpoGrande();
  if (!req.body) return "";
  const leitor = req.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.length;
    if (total > maximo) {
      await leitor.cancel().catch(() => {});
      throw new CorpoGrande();
    }
    partes.push(value);
  }
  const tudo = new Uint8Array(total);
  let p = 0;
  for (const x of partes) { tudo.set(x, p); p += x.length; }
  return new TextDecoder().decode(tudo);
}

export const conectar = (): Db =>
  createClient(URL_SB, CHAVE_SERVICO, { auth: { persistSession: false, autoRefreshToken: false } });

// Registro de segurança estruturado (JSON). Nunca recebe senha, token ou código.
export const registrador = (db: Db, ip: string | null) =>
  (evento: string, user_id: string | null, detalhe: Record<string, unknown> = {}) =>
    db.from("seguranca_log").insert({ evento, user_id, ip, detalhe }).then(() => {}, () => {});

// Quantos eventos aconteceram há pouco (base dos limites de tentativas).
export async function contar(db: Db, f: { eventos: string[]; minutos: number; ip?: string | null; user_id?: string | null }) {
  let q = db.from("seguranca_log").select("id", { count: "exact", head: true })
    .in("evento", f.eventos).gte("criado_em", new Date(Date.now() - f.minutos * 60_000).toISOString());
  if (f.ip) q = q.eq("ip", f.ip);
  if (f.user_id) q = q.eq("user_id", f.user_id);
  const { count } = await q;
  return count || 0;
}

// Confere o token do usuário no servidor de login e devolve quem é e o nível (aal1/aal2).
export async function quemChama(db: Db, req: Request) {
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (jwt.split(".").length !== 3) return null;
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data?.user) return null;
  let aal = "aal1";
  try {
    const b = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    aal = JSON.parse(atob(b + "===".slice((b.length + 3) % 4))).aal || "aal1";
  } catch { /* fica aal1 */ }
  return { user: data.user, aal, jwt };
}

// Mesma regra de MFA usada nas regras de acesso do banco.
export async function mfaOk(db: Db, userId: string, aal: string) {
  const { data, error } = await db.rpc("mfa_ok_para", { p_user: userId, p_aal: aal });
  return !error && data === true; // erro = nega (falha segura)
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export { semControle } from "./texto.ts";
