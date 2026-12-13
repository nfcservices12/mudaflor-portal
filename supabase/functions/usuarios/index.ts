// Gestão de acessos do portal MudaFlor.
// Só a EQUIPE (tabela membros, papel "equipe") com a verificação em 2 etapas feita pode usar.
// Ações: listar, eventos (registro de segurança), criar, atualizar, remover, resetar_mfa.
// Toda mudança de acesso fica registrada em seguranca_log.
import { z } from "npm:zod@4.6.7";
import {
  cabecalhos, conectar, contar, CorpoGrande, EMAIL, ipDe, lerCorpo, mfaOk, origemRecusada,
  quemChama, registrador, responder, semControle, UUID,
} from "../_shared/comum.ts";

z.config(z.locales.pt());

const nome = z.string().transform(semControle).pipe(z.string().min(1, "Informe o nome.").max(120));
const codigo = z.string().transform(semControle).pipe(z.string().max(30)).optional().default("");
const papel = z.enum(["equipe", "cliente"]);
const id = z.string().regex(UUID, "Usuário inválido.");
const senha = z.string().min(10).max(72).regex(/[A-Za-z]/).regex(/\d/);
const MSG_SENHA = "A senha precisa de 10 a 72 caracteres, com letras e números. Toque em Gerar.";

const Pedido = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("listar") }),
  z.object({ acao: z.literal("eventos") }),
  z.object({
    acao: z.literal("criar"),
    email: z.string().trim().toLowerCase().max(254).regex(EMAIL, "E-mail inválido."),
    senha: z.string(), nome, papel, cliente_codigo: codigo,
  }),
  z.object({
    acao: z.literal("atualizar"), user_id: id, nome, papel, cliente_codigo: codigo,
    senha: z.string().optional().default(""), bloqueado: z.boolean().optional(),
  }),
  z.object({ acao: z.literal("remover"), user_id: id }),
  z.object({ acao: z.literal("resetar_mfa"), user_id: id }),
]);

// eventos que contam como "tentativa suspeita" no painel
const SUSPEITOS = ["envio_recusado", "ip_bloqueado", "gestao_negada", "codigo_recuperacao_falhou", "monitor_negado"];

Deno.serve(async (req) => {
  const cors = cabecalhos(req);
  const resp = (corpo: unknown, status = 200) => responder(cors, status, corpo);
  const erro = (msg: string, status = 400) => resp({ erro: msg }, status);

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return erro("Método não permitido", 405);
  if (origemRecusada(req)) return erro("Origem não autorizada.", 403);

  const db = conectar();
  const log = registrador(db, ipDe(req));

  // Quem está chamando? (token conferido no servidor de login)
  const quem = await quemChama(db, req);
  if (!quem) return erro("Sessão inválida. Entre de novo.", 401);
  const eu = quem.user.id;

  const { data: meu } = await db.from("membros").select("papel,nome").eq("user_id", eu).maybeSingle();
  if (meu?.papel !== "equipe") {
    await log("gestao_negada", eu, { motivo: "não é equipe" });
    return erro("Só a equipe MudaFlor pode gerenciar acessos.", 403);
  }
  if (!(await mfaOk(db, eu, quem.aal))) {
    await log("gestao_negada", eu, { motivo: "sem verificação em 2 etapas" });
    return erro("Confirme a verificação em 2 etapas para gerenciar acessos.", 403);
  }

  let p: z.infer<typeof Pedido>;
  try {
    const r = Pedido.safeParse(JSON.parse(await lerCorpo(req, 20_000)));
    if (!r.success) {
      const i = r.error.issues[0];
      return erro(i.path[0] === "senha" ? MSG_SENHA : i.message.endsWith(".") ? i.message : "Pedido inválido.");
    }
    p = r.data;
  } catch (e) {
    return erro(e instanceof CorpoGrande ? "Pedido grande demais." : "Pedido inválido.");
  }

  try {
    if (p.acao === "listar") {
      const { data: membros, error } = await db
        .from("membros").select("user_id,nome,papel,cliente_codigo,criado_em").order("criado_em");
      if (error) throw error;
      const { data: mfa } = await db.rpc("mfa_status_membros");
      const comMfa = new Set((mfa || []).filter((x: { tem_mfa: boolean }) => x.tem_mfa).map((x: { user_id: string }) => x.user_id));
      const usuarios = [];
      for (const m of membros || []) {
        const { data } = await db.auth.admin.getUserById(m.user_id);
        usuarios.push({
          ...m,
          email: data?.user?.email || "",
          ultimo_acesso: data?.user?.last_sign_in_at || null,
          bloqueado: !!(data?.user?.banned_until && new Date(data.user.banned_until) > new Date()),
          mfa: comMfa.has(m.user_id),
          eu: m.user_id === eu,
        });
      }
      const { data: cods } = await db.from("programacao").select("cliente_codigo,cliente_nome").limit(5000);
      const mapa: Record<string, string> = {};
      for (const c of cods || []) if (c.cliente_codigo) mapa[c.cliente_codigo] = c.cliente_nome || "";
      const clientes = Object.entries(mapa).map(([codigo, nome]) => ({ codigo, nome }))
        .sort((a, b) => a.nome.localeCompare(b.nome));
      return resp({ usuarios, clientes });
    }

    if (p.acao === "eventos") {
      const { data: ev, error } = await db.from("seguranca_log")
        .select("criado_em,evento,user_id,ip,detalhe").order("criado_em", { ascending: false }).limit(80);
      if (error) throw error;
      const { data: ms } = await db.from("membros").select("user_id,nome");
      const nomes: Record<string, string> = {};
      for (const m of ms || []) nomes[m.user_id] = m.nome;
      const alertas_7d = await contar(db, { eventos: SUSPEITOS, minutos: 7 * 1440 });
      const falhas_login_7d = await contar(db, { eventos: ["login_falhou"], minutos: 7 * 1440 });
      return resp({
        alertas_7d, falhas_login_7d,
        eventos: (ev || []).map((e) => ({ ...e, nome: e.user_id ? nomes[e.user_id] || "Acesso removido" : null, user_id: undefined })),
      });
    }

    if (p.acao === "criar") {
      if (!senha.safeParse(p.senha).success) return erro(MSG_SENHA);
      if (p.papel === "cliente" && !p.cliente_codigo) return erro("Informe o código do cliente.");
      // freio contra abuso: no máximo 30 acessos novos por hora por pessoa da equipe
      if ((await contar(db, { eventos: ["acesso_criado"], minutos: 60, user_id: eu })) >= 30)
        return erro("Muitos acessos criados em pouco tempo. Aguarde uma hora.", 429);
      const { data: novo, error } = await db.auth.admin.createUser({
        email: p.email, password: p.senha, email_confirm: true, user_metadata: { nome: p.nome },
      });
      if (error) {
        if (/already|registered|exists/i.test(error.message)) return erro("Já existe um acesso com esse e-mail.");
        throw error;
      }
      const { error: e2 } = await db.from("membros").insert({
        user_id: novo.user.id, nome: p.nome, papel: p.papel, cliente_codigo: p.papel === "cliente" ? p.cliente_codigo : null,
      });
      if (e2) { await db.auth.admin.deleteUser(novo.user.id); throw e2; }
      await log("acesso_criado", eu, { para: p.nome, papel: p.papel, codigo: p.papel === "cliente" ? p.cliente_codigo : null });
      return resp({ ok: true });
    }

    if (p.acao === "atualizar") {
      if (p.papel === "cliente" && !p.cliente_codigo) return erro("Informe o código do cliente.");
      if (p.user_id === eu && p.papel !== "equipe") return erro("Você não pode tirar o seu próprio acesso de equipe.");
      const extra: Record<string, unknown> = {};
      if (p.senha) {
        if (!senha.safeParse(p.senha).success) return erro(MSG_SENHA);
        extra.password = p.senha;
      }
      if (typeof p.bloqueado === "boolean") {
        if (p.user_id === eu && p.bloqueado) return erro("Você não pode bloquear o seu próprio acesso.");
        extra.ban_duration = p.bloqueado ? "876000h" : "none";
      }
      const { data: antes } = await db.from("membros").select("papel").eq("user_id", p.user_id).maybeSingle();
      if (!antes) return erro("Acesso não encontrado.", 404);
      const { data: authAntes } = await db.auth.admin.getUserById(p.user_id);
      const estavaBloq = !!(authAntes?.user?.banned_until && new Date(authAntes.user.banned_until) > new Date());
      const { error } = await db.from("membros")
        .update({ nome: p.nome, papel: p.papel, cliente_codigo: p.papel === "cliente" ? p.cliente_codigo : null })
        .eq("user_id", p.user_id);
      if (error) throw error;
      if (Object.keys(extra).length) {
        const { error: e3 } = await db.auth.admin.updateUserById(p.user_id, extra);
        if (e3) throw e3;
      }
      // senha trocada ou acesso bloqueado: derruba as sessões abertas dessa pessoa
      if (extra.password || p.bloqueado === true) await db.rpc("encerrar_sessoes", { p_user: p.user_id });
      const mud: string[] = [];
      if (antes.papel !== p.papel) mud.push("tipo: " + p.papel);
      if (extra.password) mud.push("senha trocada");
      if (typeof p.bloqueado === "boolean" && p.bloqueado !== estavaBloq) mud.push(p.bloqueado ? "bloqueado" : "desbloqueado");
      await log("acesso_alterado", eu, { para: p.nome, mudancas: mud });
      return resp({ ok: true });
    }

    if (p.acao === "resetar_mfa") {
      const { data: alvo } = await db.from("membros").select("nome").eq("user_id", p.user_id).maybeSingle();
      if (!alvo) return erro("Acesso não encontrado.", 404);
      const { data: f, error } = await db.auth.admin.mfa.listFactors({ userId: p.user_id });
      if (error) throw error;
      for (const x of f?.factors || []) {
        const { error: e } = await db.auth.admin.mfa.deleteFactor({ id: x.id, userId: p.user_id });
        if (e) throw e;
      }
      await db.from("mfa_recuperacao").delete().eq("user_id", p.user_id);
      await db.rpc("encerrar_sessoes", { p_user: p.user_id });
      await log("mfa_resetado", eu, { para: alvo.nome });
      return resp({ ok: true });
    }

    if (p.acao === "remover") {
      if (p.user_id === eu) return erro("Você não pode remover o seu próprio acesso.");
      const { data: alvo } = await db.from("membros").select("nome").eq("user_id", p.user_id).maybeSingle();
      await db.from("membros").delete().eq("user_id", p.user_id);
      const { error } = await db.auth.admin.deleteUser(p.user_id);
      if (error) throw error;
      await log("acesso_removido", eu, { para: alvo?.nome || "" });
      return resp({ ok: true });
    }

    return erro("Ação desconhecida.");
  } catch (e) {
    console.error("usuarios", p.acao, (e as { code?: string })?.code || "erro");
    await log("erro_servidor", eu, { funcao: "usuarios", acao: p.acao });
    return erro("Não foi possível concluir. Tente de novo.", 500);
  }
});
