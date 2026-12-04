/**
 * O que uma resposta HTTP vista pelo smoke de navegador diz sobre o DEPLOY.
 *
 * Mora fora do `smoke-browser.mjs` porque aquele script roda `main()` na importação: a régua que
 * decide se um deploy reprova precisa de teste.
 *
 * | resposta | veredito |
 * |---|---|
 * | 5xx do app (rota, chunk, server component) | `reprova` — é o sinal que separou página quebrada de sã |
 * | 5xx do `/api/image-proxy` MARCADO por ele (`x-image-proxy`) | `ruido` — o SITE DE ORIGEM da capa falhou, não o app |
 * | 5xx do `/api/image-proxy` SEM a marca | `reprova` — a rota estourou, ou foi a borda do Fly |
 * | o resto | `ok` (4xx é o piso de ruído conhecido; é contado à parte, pelo console) |
 *
 * 🔴 A marca é o que separa os dois 5xx do proxy, e é por isso que ela tem de vir da ROTA, não do
 * caminho: uma regra "5xx em /api/image-proxy é ruído" esconderia o dia em que a rota quebrar.
 * Até 12/2026 o smoke reprovava um deploy por um 502 intermitente que era só o site de uma capa.
 */

/** Cabeçalho que o `/api/image-proxy` põe nas falhas que são do site de origem. */
export const MARCA_DO_PROXY = "x-image-proxy"

/**
 * @param {{ status: number, pathname: string, marca: string | null | undefined }} r
 * @returns {"reprova" | "ruido" | "ok"}
 */
export function classificarResposta({ status, pathname, marca }) {
  if (status < 500) return "ok"
  if (pathname.startsWith("/api/image-proxy") && marca) return "ruido"
  return "reprova"
}
