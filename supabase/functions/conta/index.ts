// Conta da própria pessoa: códigos de recuperação da verificação em 2 etapas.
// Ações:
//   status         -> tem MFA? quantos códigos restam?
//   codigos_gerar  -> gera 10 códigos novos (precisa estar com a 2ª etapa feita, aal2)
//   codigo_usar    -> perdeu o celular: um código válido remove o app autenticador antigo,
//                     derruba as outras sessões e a pessoa cadastra um app novo.
// Limite: 5 códigos errados em 15 minutos por pessoa (ou 10 por IP) bloqueiam novas tentativas.
import { z } from "npm:zod@4.6.7";
import {
  cabecalhos, conectar, contar, CorpoGrande, ipDe, lerCorpo, origemRecusada, quemChama, registrador, responder,
} from "../_shared/comum.ts";

const Pedido = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("status") }),
  z.object({ acao: z.literal("codigos_gerar") }),
  z.object({ acao: z.literal("codigo_usar"), codigo: z.string().max(40) }),
]);

Deno.serve(async (req) => {
  const cors = cabecalhos(req);
  const resp = (corpo: unknown, status = 200) => responder(cors, status, corpo);
  const erro = (msg: string, status = 400) => resp({ erro: msg }, status);

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return erro("Método não permitido", 405);
  if (origemRecusada(req)) return erro("Origem não autorizada.", 403);

  const db = conectar();
  const ip = ipDe(req);
  const log = registrador(db, ip);

  const quem = await quemChama(db, req);
  if (!quem) return erro("Sessão inválida. Entre de novo.", 401);
  const eu = quem.user.id;
  const { data: membro } = await db.from("membros").select("papel").eq("user_id", eu).maybeSingle();
  if (!membro) return erro("Acesso não liberado.", 403);

  let p: z.infer<typeof Pedido>;
  try {
    const r = Pedido.safeParse(JSON.parse(await lerCorpo(req, 2_000)));
    if (!r.success) return erro("Pedido inválido.");
    p = r.data;
  } catch (e) {
    return erro(e instanceof CorpoGrande ? "Pedido grande demais." : "Pedido inválido.");
  }

  try {
    const fatores = async () => {
      const { data, error } = await db.auth.admin.mfa.listFactors({ userId: eu });
      if (error) throw error;
      return data?.factors || [];
    };

    if (p.acao === "status") {
      const tem = (await fatores()).some((f) => f.status === "verified");
      const { data: n } = await db.rpc("mfa_codigos_restantes", { p_user: eu });
      return resp({ tem_mfa: tem, codigos_restantes: tem ? n || 0 : 0, aal: quem.aal });
    }

    if (p.acao === "codigos_gerar") {
      const tem = (await fatores()).some((f) => f.status === "verified");
      if (!tem || quem.aal !== "aal2") return erro("Confirme a verificação em 2 etapas antes de gerar códigos.", 403);
      const { data, error } = await db.rpc("mfa_codigos_novos", { p_user: eu });
      if (error) throw error;
      await log("codigos_gerados", eu, {});
      return resp({ codigos: data });
    }

    if (p.acao === "codigo_usar") {
      if ((await contar(db, { eventos: ["codigo_recuperacao_falhou"], minutos: 15, user_id: eu })) >= 5 ||
        (ip && (await contar(db, { eventos: ["codigo_recuperacao_falhou"], minutos: 15, ip })) >= 10)) {
        return erro("Muitas tentativas. Aguarde 15 minutos.", 429);
      }
      const { data: ok, error } = await db.rpc("mfa_codigo_usar", { p_user: eu, p_codigo: p.codigo });
      if (error) throw error;
      if (!ok) {
        await log("codigo_recuperacao_falhou", eu, {});
        return erro("Código inválido ou já usado.");
      }
      for (const f of await fatores()) {
        const { error: e } = await db.auth.admin.mfa.deleteFactor({ id: f.id, userId: eu });
        if (e) throw e;
      }
      await db.auth.admin.signOut(quem.jwt, "others").catch(() => {});
      await log("codigo_recuperacao_usado", eu, {});
      return resp({ ok: true });
    }

    return erro("Ação desconhecida.");
  } catch (e) {
    console.error("conta", p.acao, (e as { code?: string })?.code || "erro");
    await log("erro_servidor", eu, { funcao: "conta", acao: p.acao });
    return erro("Não foi possível concluir. Tente de novo.", 500);
  }
});
