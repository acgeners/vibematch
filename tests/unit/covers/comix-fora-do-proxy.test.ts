import { describe, it, expect } from "vitest"
import { getCoverImageSrc, PROXIED_COVER_HOSTS } from "@/lib/image-proxy"
import { isAllowedCoverHost } from "@/lib/server/covers/cover-host-policy"

/**
 * 30/11/2026: as capas da Comix quebravam em produção e carregavam no Mac. A Comix bloqueia
 * o IP do Fly (403 pelo `/api/image-proxy` em 8 de 8) e serve o navegador do leitor (6 de 6
 * num Chromium com a origem do app). O conserto é o navegador buscar direto.
 *
 * As duas listas têm papéis diferentes, e a armadilha é tratá-las como uma:
 * - `PROXIED_COVER_HOSTS`: por onde o NAVEGADOR busca;
 * - `isAllowedCoverHost`: o que o SERVIDOR pode buscar (capa pro modelo, medição). É guarda
 *   de SSRF. Tirar a Comix daqui faria a avaliação de IA parar de receber a capa dela.
 */
describe("capa da Comix: direto no navegador, ainda permitida ao servidor", () => {
  const COMIX = "https://static.comix.to/370b/i/0/2c/69a96dd8987a5.jpg"

  it("o navegador busca a capa da Comix direto, sem o proxy do Fly", () => {
    expect(getCoverImageSrc(COMIX)).toBe(COMIX)
  })

  it("o servidor continua podendo buscá-la (capa enviada ao modelo, medição)", () => {
    expect(isAllowedCoverHost("static.comix.to")).toBe(true)
  })

  it("todo host proxied também é permitido ao servidor (o proxy é um fetch de servidor)", () => {
    for (const h of PROXIED_COVER_HOSTS) expect(isAllowedCoverHost(h)).toBe(true)
  })
})
