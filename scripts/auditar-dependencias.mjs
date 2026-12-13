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
// Algumas falhas aparecem como "todas as versões" porque a versão corrigida não está no npm
// (caso da SheetJS, distribuída pelo site oficial). Nesses casos vale a faixa informada pelo GitHub.
const partes = (v) => v.split(".").map((n) => parseInt(n, 10) || 0);
const compara = (a, b) => { const x = partes(a), y = partes(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
async function afeta(id, nome, versao) {
  const v = await (await fetch("https://api.osv.dev/v1/vulns/" + id)).json();
  for (const a of v.affected || []) {
    if (a.package?.name !== nome) continue;
    const temFim = (a.ranges || []).some((r) => (r.events || []).some((e) => e.fixed || e.last_affected));
    const faixa = a.database_specific?.last_known_affected_version_range || "";
    const m = /^(<=?)\s*([\d.]+)$/.exec(faixa.trim());
    if (!temFim && m) {
      const c = compara(versao, m[2]);
      const dentro = m[1] === "<" ? c < 0 : c <= 0;
      if (!dentro) { console.log(`${nome}@${versao}: ${id} só afeta ${faixa}; versão usada está fora.`); return false; }
    }
    return true;
  }
  return true;
}
for (let i = 0; i < results.length; i++) {
  for (const v of results[i].vulns || []) {
    if (await afeta(v.id, lista[i].nome, lista[i].versao)) {
      problemas.push(`${lista[i].nome}@${lista[i].versao}: falha conhecida ${v.id} (https://osv.dev/vulnerability/${v.id})`);
    }
  }
}

if (problemas.length) {
  console.error("Problemas encontrados:\n- " + problemas.join("\n- "));
  process.exit(1);
}
console.log("Nenhuma falha conhecida e todas as versões fixadas.");
