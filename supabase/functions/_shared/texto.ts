// tira caracteres de controle (quebras de linha, nulos) de textos curtos
// deno-lint-ignore no-control-regex
export const semControle = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
