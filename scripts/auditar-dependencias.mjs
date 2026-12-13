// Auditoria de dependências (equivalente ao "npm audit" para este projeto).
// 1) Confere se toda dependência está com versão FIXA (x.y.z), sem "@2" ou "^".
// 2) Consulta a base pública de falhas OSV (osv.dev) e falha se alguma versão usada tiver falha conhecida.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const deps = new Map(); // "nome@versao" -> arquivo
const problemas = [];

function varrer(pasta) {
  for (const nome of readdirSync(pasta)) {
    const p = join(pasta, nome);
    if (statSync(p).isDirectory()) { varrer(p); continue; }
    if (!/\.(ts|js|mjs)$/.test(nome)) continue;
    const texto = readFileSync(p, "utf8");
    for (const m of texto.matchAll(/["'](npm|jsr):(@[a-z0-9._-]+\/[a-z0-9._-]+|[a-z0-9._-]+)(?:@([^"'/]+))?(?:\/[^"']*)?["']/gi)) {
      const [, fonte, pacote, versao] = m;
      if (!versao || !/^\d+\.\d+\.\d+$/.test(versao)) problemas.push(`${p}: ${fonte}:${pacote} sem versão fixa (${versao || "nenhuma"})`);
      else if (fonte === "npm") deps.set(`${pacote}@${versao}`, p);
    }
  }
}
varrer("supabase/functions");

// biblioteca de Excel servida pelo portal
const xlsx = readFileSync("vendor/xlsx.versao", "utf8").trim();
if (!/^\d+\.\d+\.\d+$/.test(xlsx)) problemas.push(`vendor/xlsx.versao inválida: ${xlsx}`);
else deps.set(`xlsx@${xlsx}`, "vendor/xlsx.full.min.js");
const arquivoXlsx = readFileSync("vendor/xlsx.full.min.js", "utf8");
if (!arquivoXlsx.includes(`version="${xlsx}"`)) problemas.push(`vendor/xlsx.full.min.js não é a versão ${xlsx}`);
const sri = readFileSync("vendor/xlsx.sri", "utf8").trim();
if (!readFileSync("js/portal.js", "utf8").includes(sri)) problemas.push("js/portal.js não usa o hash (SRI) de vendor/xlsx.sri");

const lista = [...deps.keys()].map((d) => { const i = d.lastIndexOf("@"); return { nome: d.slice(0, i), versao: d.slice(i + 1) }; });
console.log("Dependências:", lista.map((d) => `${d.nome}@${d.versao}`).join(", "));

if (process.env.SEM_OSV) { console.log(problemas.length ? problemas : "ok (sem consulta OSV)"); process.exit(problemas.length ? 1 : 0); }
const r = await fetch("https://api.osv.dev/v1/querybatch", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ queries: lista.map((d) => ({ package: { name: d.nome, ecosystem: "npm" }, version: d.versao })) }),
});
if (!r.ok) { console.error("Não consegui consultar osv.dev:", r.status); process.exit(1); }
const { results } = await r.json();
results.forEach((res, i) => {
  for (const v of res.vulns || []) problemas.push(`${lista[i].nome}@${lista[i].versao}: falha conhecida ${v.id} (https://osv.dev/vulnerability/${v.id})`);
});

if (problemas.length) {
  console.error("Problemas encontrados:\n- " + problemas.join("\n- "));
  process.exit(1);
}
console.log("Nenhuma falha conhecida e todas as versões fixadas.");
