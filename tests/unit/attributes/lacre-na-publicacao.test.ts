import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { sealedLevelAttributes } from "@/lib/attributes/levels"
import { versionForSeal } from "@/lib/attributes/levels-prompt"

/**
 * D6 (30/12/2026): o lacre dos dois atributos protegidos termina na PUBLICAÇÃO. O padrão do código continua lacrado
 * (qualquer outro ambiente, o local incluído, segue com o lacre); quem o encerra em produção é o fly.toml, no build E
 * no servidor, com o mesmo valor.
 */
const ler = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8")

describe("lacre dos atributos protegidos na publicação", () => {
  it("o padrão do código segue lacrado; vazio encerra", () => {
    expect([...sealedLevelAttributes(undefined)].sort()).toEqual(["protagonista_marcante", "tragedia"])
    expect([...sealedLevelAttributes("")]).toEqual([])
    expect(versionForSeal("v8", sealedLevelAttributes(""))).toBe("v8+lacre=nenhum")
  })
  it("o fly.toml declara o fim do lacre no build e no servidor, com o mesmo valor", () => {
    const toml = ler("fly.toml")
    const inicio = (cab: string) => toml.search(new RegExp(`^\\s*\\[${cab.replace(".", "\\.")}\\]\\s*$`, "m"))
    const build = toml.slice(inicio("build.args"), inicio("env"))
    const env = toml.slice(inicio("env"))
    expect(build).toMatch(/^\s*NEXT_PUBLIC_NIVEIS_LACRE = ""\s*$/m)
    expect(env).toMatch(/^\s*NEXT_PUBLIC_NIVEIS_LACRE = ""\s*$/m)
  })
  it("o Dockerfile repassa o lacre ao build (antes do npm run build)", () => {
    const d = ler("Dockerfile")
    const build = d.indexOf("RUN npm run build")
    expect(d.indexOf("ARG NEXT_PUBLIC_NIVEIS_LACRE")).toBeGreaterThan(-1)
    expect(d.indexOf("ARG NEXT_PUBLIC_NIVEIS_LACRE")).toBeLessThan(build)
    expect(d.indexOf("ENV NEXT_PUBLIC_NIVEIS_LACRE=$NEXT_PUBLIC_NIVEIS_LACRE")).toBeLessThan(build)
  })
})
