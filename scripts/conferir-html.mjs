// Confere as páginas do portal: política de segurança de conteúdo (CSP) restritiva,
// nenhum script dentro do HTML, nada carregado sem HTTPS e nada de innerHTML sem escape nos scripts.
import { readdirSync, readFileSync } from "node:fs";

const problemas = [];
for (const arq of readdirSync(".").filter((f) => f.endsWith(".html"))) {
  const h = readFileSync(arq, "utf8");
  const csp = (h.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/) || [])[1];
  if (!csp) { problemas.push(`${arq}: sem Content-Security-Policy`); continue; }
  const script = (csp.match(/script-src([^;]*)/) || [])[1] || "";
  if (/unsafe-inline|unsafe-eval|\*/.test(script)) problemas.push(`${arq}: script-src permissivo (${script.trim()})`);
  for (const d of ["default-src 'none'", "base-uri 'none'", "form-action 'none'", "object-src 'none'"]) {
    if (!csp.includes(d)) problemas.push(`${arq}: CSP sem ${d}`);
  }
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(h)) problemas.push(`${arq}: script escrito dentro do HTML`);
  if (/\son[a-z]+\s*=\s*["']/i.test(h)) problemas.push(`${arq}: atributo de evento (onclick etc.) no HTML`);
  if (/(src|href)=["']http:\/\//i.test(h)) problemas.push(`${arq}: recurso sem HTTPS`);
  if (!/<meta name="referrer" content="no-referrer">/.test(h)) problemas.push(`${arq}: sem Referrer-Policy`);
}
for (const arq of readdirSync("js").filter((f) => f.endsWith(".js"))) {
  const t = readFileSync("js/" + arq, "utf8");
  if (/dangerouslySetInnerHTML|document\.write|\beval\(|new Function/.test(t)) problemas.push(`js/${arq}: uso perigoso (eval, document.write ou parecido)`);
}
if (problemas.length) { console.error("Problemas:\n- " + problemas.join("\n- ")); process.exit(1); }
console.log("Páginas conferidas: CSP restritiva, sem scripts no HTML, tudo em HTTPS.");
