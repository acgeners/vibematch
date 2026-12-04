"use client"
/* eslint-disable @next/next/no-img-element -- ponto único de <img> de capa, com fallback/proxy próprios; next/image não cabe (urls externas variadas + unoptimized) */

import { useCallback, useMemo, useState } from "react"
import { getCoverImageSrc } from "@/lib/image-proxy"
import { cn } from "@/lib/utils"

/**
 * Capa de obra com tratamento de erro embutido: roteia hosts problemáticos pelo
 * proxy (`getCoverImageSrc`), e ao falhar uma imagem (link morto, hotlink
 * bloqueado, CDN fora) tenta a próxima candidata; quando todas falham, mostra um
 * placeholder "—" em vez do ícone de imagem quebrada do browser.
 *
 * Drop-in pros `<img>` de capa espalhados pelo app. Passe `url` (capa única) ou
 * `urls` (várias, primária primeiro) pra habilitar o fallback entre capas.
 */
export function CoverImage({
  url,
  urls,
  alt = "",
  className,
  loading = "lazy",
}: {
  url?: string | null | undefined
  /** Candidatas em ordem de preferência (primária primeiro). Tem prioridade sobre `url`. */
  urls?: (string | null | undefined)[]
  alt?: string
  className?: string
  loading?: "lazy" | "eager"
}) {
  const candidates = useMemo(() => {
    const raw = urls && urls.length > 0 ? urls : url != null ? [url] : []
    const seen = new Set<string>()
    const out: string[] = []
    for (const u of raw) {
      if (!u) continue
      const src = getCoverImageSrc(u)
      if (src && !seen.has(src)) {
        seen.add(src)
        out.push(src)
      }
    }
    return out
  }, [urls, url])

  // Avança no onError; cards keyed por work_id no parent remontam ao trocar de obra.
  const [idx, setIdx] = useState(0)
  const src = candidates[idx]

  // Avança só se a capa que falhou ainda é a da vez: o `onError` e a checagem do ref abaixo podem
  // falar da MESMA falha, e avançar duas vezes pularia uma candidata boa.
  const falhou = useCallback(
    (srcQueFalhou: string) => setIdx((i) => (candidates[i] === srcQueFalhou ? i + 1 : i)),
    [candidates],
  )

  /**
   * 🔴 A capa que falha ANTES da hidratação não dispara `onError` nenhum. A página chega pronta do
   * servidor e o navegador já busca a imagem; se ela falha antes de o React assumir o elemento, o
   * evento passa sem ninguém escutando, e a capa fica quebrada sem cair para a próxima candidata.
   * Visto em produção em 30/11/2026 na capa grande da página da obra (Anime-Planet, 403): o
   * `currentSrc` seguia na capa recusada.
   *
   * ⚠️ Ao montar, `complete` com `naturalWidth` zero SUGERE esse caso, mas não o prova: uma imagem
   * `loading="lazy"` ainda fora da tela pode ser reportada assim em alguns navegadores. Por isso não
   * se avança direto — isso trocaria capas boas fora da tela. Reatribuir o `src` pede a imagem de
   * novo: quebrada, o erro dispara outra vez, agora com o `onError` escutando; adiada, segue adiada.
   */
  const verificarAoMontar = useCallback((img: HTMLImageElement | null) => {
    if (!img || !img.complete || img.naturalWidth !== 0) return
    const atual = img.getAttribute("src")
    if (atual) img.setAttribute("src", atual)
  }, [])

  if (!src) {
    return (
      <div
        className={cn(
          "flex items-center justify-center bg-muted text-[11px] text-muted-foreground",
          className,
        )}
        aria-hidden
      >
        —
      </div>
    )
  }

  return (
    <img
      key={src}
      src={src}
      alt={alt}
      loading={loading}
      // Decode fora da main thread — ganho nas views com dezenas de capas (grid/ranking),
      // sem risco de CLS: o espaço já é reservado pelo container/className do caller.
      decoding="async"
      className={className}
      ref={verificarAoMontar}
      onError={() => falhou(src)}
    />
  )
}
