// Validação da programação recebida (lista do que é permitido, tipos, tamanhos e faixas).
import { z } from "npm:zod@4.6.7";
import { semControle } from "../_shared/texto.ts";

z.config(z.locales.pt());
export const MAX_LINHAS = 200_000;

// número no formato brasileiro ou internacional ("1.234", "1234", "12,5")
export function numero(v: unknown): number {
  if (typeof v === "number") return v;
  let t = String(v ?? "").trim().replace(/\s/g, "");
  if (!t) return NaN;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d+,\d+$/.test(t)) t = t.replace(",", ".");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}
const texto = (max: number) =>
  z.preprocess((v) => (v == null ? "" : semControle(String(v))), z.string().max(max, `até ${max} caracteres`));
const opcional = (max: number) => texto(max).transform((s) => s || null);
const inteiro = (min: number, max: number) =>
  z.preprocess((v) => numero(v), z.number().int("número inteiro").min(min).max(max));

export const Linha = z.object({
  cliente_codigo: texto(30),
  cliente_nome: texto(200).pipe(z.string().min(1, "obrigatório")),
  tipo_pedido: texto(60),
  bloco: z.preprocess((v) => (v == null || v === "" ? 1 : numero(v)), z.number().int().min(1).max(10_000)),
  com_raiz: opcional(30),
  finalidade: opcional(30),
  dia_semana: opcional(30),
  periodo: opcional(30),
  variedade_codigo: texto(30),
  variedade_nome: texto(200).pipe(z.string().min(1, "obrigatório")),
  ano: inteiro(2000, 2100),
  semana: inteiro(1, 53),
  quantidade: inteiro(0, 100_000_000),
});

export const Envio = z.object({
  origem: z.string().max(30).regex(/^[a-z0-9_-]*$/i).optional(),
  linhas: z.array(z.unknown()).min(1, "nenhuma linha recebida").max(MAX_LINHAS, "linhas demais em um envio"),
});

// CSV com ; ou , e campos entre aspas
export function lerCsv(texto: string): Record<string, string>[] {
  const t = texto.replace(/^\uFEFF/, "");
  const primeira = t.split(/\r?\n/, 1)[0] || "";
  const sep = (primeira.match(/;/g) || []).length >= (primeira.match(/,/g) || []).length ? ";" : ",";
  const linhas: string[][] = [];
  let lin: string[] = [], cel = "", aspas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (aspas) {
      if (c === '"') { if (t[i + 1] === '"') { cel += '"'; i++; } else aspas = false; } else cel += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { lin.push(cel); cel = ""; }
    else if (c === "\n") { lin.push(cel); linhas.push(lin); lin = []; cel = ""; }
    else if (c !== "\r") cel += c;
  }
  if (cel !== "" || lin.length) { lin.push(cel); linhas.push(lin); }
  const vazias = (l: string[]) => l.every((x) => !x.trim());
  const [cab, ...resto] = linhas.filter((l) => !vazias(l));
  if (!cab) return [];
  const nomes = cab.map((h) => h.trim().toLowerCase());
  return resto.map((l) => Object.fromEntries(nomes.map((h, i) => [h, (l[i] ?? "").trim()])));
}

