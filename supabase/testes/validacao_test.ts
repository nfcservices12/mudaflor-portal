// Testes da validação da programação: deno test supabase/testes/
import { Envio, lerCsv, Linha } from "../functions/ingest/validacao.ts";

function afirma(c: unknown, msg: string) { if (!c) throw new Error(msg); }
const boa = { cliente_codigo: "1.277", cliente_nome: "Sítio Boa Vista", tipo_pedido: "Programação", bloco: "2",
  variedade_codigo: "384", variedade_nome: "Radost", ano: "2026", semana: "50", quantidade: "1.200" };

Deno.test("linha boa é aceita e números brasileiros viram inteiros", () => {
  const r = Linha.safeParse(boa);
  afirma(r.success, JSON.stringify(!r.success && r.error.issues));
  if (r.success) { afirma(r.data.quantidade === 1200 && r.data.bloco === 2 && r.data.com_raiz === null, "conversão"); }
});
Deno.test("campos fora da lista são descartados", () => {
  const r = Linha.safeParse({ ...boa, id: 99, "__proto__": { x: 1 }, admin: true });
  afirma(r.success && !("admin" in r.data) && !("id" in r.data), "campo extra passou");
});
Deno.test("recusa semana, ano, quantidade e textos inválidos", () => {
  for (const ruim of [{ semana: "54" }, { ano: "1999" }, { quantidade: "-1" }, { quantidade: "1,5" },
    { quantidade: "abc" }, { cliente_nome: "" }, { variedade_nome: "x".repeat(201) }, { cliente_codigo: "9".repeat(31) }]) {
    const r = Linha.safeParse({ ...boa, ...ruim });
    afirma(!r.success, "aceitou " + JSON.stringify(ruim));
  }
});
Deno.test("tira caracteres de controle", () => {
  const r = Linha.safeParse({ ...boa, cliente_nome: "A\u0000B\nC<script>" });
  afirma(r.success && r.data.cliente_nome === "A B C<script>", "controle");
});
Deno.test("mensagens em português", () => {
  const r = Linha.safeParse({ ...boa, semana: "60" });
  afirma(!r.success && /[áéíóúãç]|deve|maior|menor/i.test(r.error.issues[0].message), !r.success ? r.error.issues[0].message : "");
  console.log("mensagem:", !r.success && r.error.issues[0].message);
});
Deno.test("envelope limita quantidade de linhas e origem", () => {
  afirma(!Envio.safeParse({ linhas: [] }).success, "vazio");
  afirma(!Envio.safeParse({ linhas: [1], origem: "erp; drop table" }).success, "origem");
  afirma(Envio.safeParse({ linhas: [1], origem: "erp" }).success, "ok");
});
Deno.test("CSV com ; aspas e BOM", () => {
  const rows = lerCsv('﻿cliente_nome;variedade_nome;ano;semana;quantidade\r\n"Sítio; Boa Vista";"Radost ""A""";2026;50;"1.200"\r\n\r\n');
  afirma(rows.length === 1 && rows[0].cliente_nome === "Sítio; Boa Vista" && rows[0].variedade_nome === 'Radost "A"', JSON.stringify(rows));
  afirma(Linha.safeParse(rows[0]).success, "csv->linha");
});
