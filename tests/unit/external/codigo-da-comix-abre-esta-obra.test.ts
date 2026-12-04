import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { codigosRepetidos, conferirVinculo, notaDeTitulo } from "@/lib/external/comix-link-check"

/**
 * A régua de "o código da Comix vinculado abre ESTA obra?". Todos os casos saíram da medição de
 * 04/12/2026 nos 1.102 vínculos, com os códigos reais de cada página.
 */

describe("o código decide, não o título", () => {
  it("🔴 título idêntico e MangaUpdates diferente ⇒ outra obra (Special Service × mangá de 1985)", () => {
    const c = conferirVinculo({
      nossosCodigos: { mangaupdates: "21878664916", myanimelist: "174954" },
      codigosDaPagina: { mu: "3170339127" },
      nossosTitulos: ["Special Service", "정기 점검 왔습니다!"],
      titulosDaPagina: ["Special Service", "Special Service Dreamland"],
    })
    expect(c.notaTitulo).toBe(1)
    expect(c.veredito).toBe("outra_obra")
  })

  it("🔴 premissa parecida e nenhum código bate ⇒ outra obra (Villain's Chef × Training the Villain)", () => {
    const c = conferirVinculo({
      nossosCodigos: { mangaupdates: "21119385841" },
      codigosDaPagina: { anilist: "188269", mal: "181090", mu: "64920784079" },
      nossosTitulos: ["I Ended up Becoming the Villain's Personal Chef"],
      titulosDaPagina: ["I Ended Up Training the Villain Far Too Well"],
    })
    expect(c.veredito).toBe("outra_obra")
  })

  it("um código bate e outro diverge ⇒ o vínculo está certo; quem diverge é código nosso (Horimiya)", () => {
    const c = conferirVinculo({
      nossosCodigos: { anilist: "66615", myanimelist: "1", mangaupdates: "2", mangadex: "aa" },
      codigosDaPagina: { anilist: "72451", mal: "1", mu: "2", md: "aa" },
      nossosTitulos: ["Horimiya"],
      titulosDaPagina: ["Horimiya"],
    })
    expect(c.veredito).toBe("codigo_divergente")
    expect(c.bate).toEqual(["myanimelist", "mangaupdates", "mangadex"])
    expect(c.diverge).toEqual([{ fonte: "anilist", nosso: "66615", daPagina: "72451" }])
  })

  it("só o MangaDex diverge e o título bate ⇒ não condena (o MangaDex tem duplicatas)", () => {
    const c = conferirVinculo({
      nossosCodigos: { mangadex: "820d8cfb" },
      codigosDaPagina: { md: "6a234f64" },
      nossosTitulos: ["Becoming the Heroine Out of Spite", "Suddenly I Decided to Become the Female Lead"],
      titulosDaPagina: ["Suddenly I Decided to Become the Female Lead"],
    })
    expect(c.veredito).toBe("codigo_divergente")
  })

  it("só o MangaDex diverge e o título também ⇒ outra obra", () => {
    const c = conferirVinculo({
      nossosCodigos: { mangadex: "990c2398" },
      codigosDaPagina: { md: "11111111" },
      nossosTitulos: ["Maka-Maka"],
      titulosDaPagina: ["Don't Be Gentle, Rough Me Up ~ BDSM With My Boyfriend ~"],
    })
    expect(c.veredito).toBe("outra_obra")
  })

  it("códigos batendo ⇒ confirmado, mesmo com o título em outra língua", () => {
    const c = conferirVinculo({
      nossosCodigos: { anilist: "185150" },
      codigosDaPagina: { anilist: "185150", mu: "999" },
      nossosTitulos: ["The Snake and the Rabbit's Mating Season"],
      titulosDaPagina: ["The Estrous Period of the Snake and the Rabbit"],
    })
    expect(c.veredito).toBe("confirmado")
  })

  it("página sem código comparável ⇒ só o título, e título diferente é 'conferir', nunca 'outra obra'", () => {
    const base = { nossosCodigos: { anilist: "1" }, codigosDaPagina: undefined }
    expect(conferirVinculo({ ...base, nossosTitulos: ["Maka-Maka"], titulosDaPagina: ["Don't Be Gentle, Rough Me Up"] }).veredito).toBe(
      "titulo_divergente",
    )
    expect(conferirVinculo({ ...base, nossosTitulos: ["Maka-Maka"], titulosDaPagina: ["Maka-Maka"] }).veredito).toBe("titulo_confere")
  })

  it("apóstrofo curvo não derruba o título", () => {
    expect(notaDeTitulo(["The Sultan’s Prize"], ["The Sultan's Prize"])).toBe(1)
  })
})

describe("código em mais de uma obra", () => {
  it("relata só o código com 2+ obras distintas", () => {
    const r = codigosRepetidos([
      { workId: "prize", codigo: "nn63e" },
      { workId: "love", codigo: "nn63e" },
      { workId: "maka", codigo: "2122k" },
      { workId: "maka", codigo: "2122k" },
    ])
    expect([...r.keys()]).toEqual(["nn63e"])
    expect(r.get("nn63e")!.sort()).toEqual(["love", "prize"])
  })
})

describe("o script usa a régua", () => {
  it("conferir-links-comix compara pelos códigos da página e sai com 1 quando acha outra obra", () => {
    const src = readFileSync("scripts/conferir-links-comix.ts", "utf8")
    expect(src).toMatch(/conferirVinculo\(\{/)
    expect(src).toMatch(/codigosDaPagina: detail\.links/)
    expect(src).toMatch(/codigosRepetidos\(/)
    expect(src).toMatch(/if \(!passou \|\| outraObra\) process\.exitCode = 1/)
  })
})
