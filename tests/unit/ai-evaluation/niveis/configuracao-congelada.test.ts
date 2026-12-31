import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { describe, expect, it } from "vitest"
import { FERRAMENTA_B_JSON, ORIGEM_DOS_ASSETS, SISTEMA_B, TAGS_ADULTO_ATO, TAGS_ADULTO_PRELIMINARES, V3_TIPO_POR_TAG, V3_TRECHOS } from "@/lib/ai-evaluation/niveis/assets.generated"
import { NIVEIS_ATRIBUTOS, NIVEIS_CATEGORICOS, niveisExplicitosDeConteudoAdulto } from "@/lib/ai-evaluation/niveis/atributos"
import { NIVEIS_EFFORT, NIVEIS_FERRAMENTA, NIVEIS_MAX_TOKENS, NIVEIS_MODELO, NIVEIS_SHA256_CONGELADOS } from "@/lib/ai-evaluation/niveis/config"
import { PROMPT_VERSION } from "@/lib/ai-evaluation/service"

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex")

describe("Níveis · a configuração B aprovada, byte a byte", () => {
  it("o sistema e a ferramenta embutidos têm os sha256 congelados em 22/12/2026 (85221d83… · b2d4f231…)", () => {
    expect(sha(SISTEMA_B)).toBe(NIVEIS_SHA256_CONGELADOS.sistema)
    expect(sha(FERRAMENTA_B_JSON)).toBe(NIVEIS_SHA256_CONGELADOS.ferramenta)
    expect(ORIGEM_DOS_ASSETS.sistema.sha256).toBe(NIVEIS_SHA256_CONGELADOS.sistema)
    expect(ORIGEM_DOS_ASSETS.ferramenta.sha256).toBe(NIVEIS_SHA256_CONGELADOS.ferramenta)
  })

  it("as tabelas do montador são as de 09/12 e 17/12 (sha das fontes, contagens dos grupos)", () => {
    expect(ORIGEM_DOS_ASSETS.tagsAdulto.sha256.startsWith("ddec20a4e88a59f5")).toBe(true)
    expect(ORIGEM_DOS_ASSETS.v3Trechos.sha256.startsWith("24d53669fc5a07d3")).toBe(true)
    expect(ORIGEM_DOS_ASSETS.v3Tags.sha256.startsWith("80d97a5500cd9641")).toBe(true)
    expect(TAGS_ADULTO_ATO).toHaveLength(86)
    expect(TAGS_ADULTO_PRELIMINARES).toHaveLength(8)
    expect(V3_TRECHOS.ordem_dos_tipos).toEqual(["ato", "acontece", "prelim", "sexual"])
    expect(Object.keys(V3_TIPO_POR_TAG).length).toBeGreaterThan(80)
  })

  it("os parâmetros são os do teste em medium: Opus 5.5, effort medium, 16.000 tokens, ferramenta registrar_atributos", () => {
    expect(NIVEIS_MODELO).toBe("claude-opus-5-5")
    expect(NIVEIS_EFFORT).toBe("medium")
    expect(NIVEIS_MAX_TOKENS).toBe(16000)
    expect(NIVEIS_FERRAMENTA.name).toBe("registrar_atributos")
    expect(NIVEIS_FERRAMENTA.input_schema.required).toHaveLength(16)
  })

  it("o arquivo gerado não foi editado à mão: o gerador refaz o mesmo conteúdo quando as fontes estão na máquina", () => {
    const aud = process.env.NIVEIS_AUDITORIA
    if (!aud) return // sem a pasta Auditoria (NIVEIS_AUDITORIA) as fontes não estão aqui; os sha acima continuam valendo
    const fonte = path.join(aud, ORIGEM_DOS_ASSETS.sistema.arquivo)
    if (!fs.existsSync(fonte)) return
    const antes = fs.readFileSync("lib/ai-evaluation/niveis/assets.generated.ts", "utf8")
    execFileSync("node", ["scripts/niveis/gerar-assets.mjs"], { encoding: "utf8" })
    expect(fs.readFileSync("lib/ai-evaluation/niveis/assets.generated.ts", "utf8")).toBe(antes)
  })
})

describe("Níveis · os 15 atributos derivam da ferramenta", () => {
  it("são 15, na ordem das seções do sistema, com os níveis do enum", () => {
    expect(NIVEIS_ATRIBUTOS.map((a) => a.secao)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1))
    for (const a of NIVEIS_ATRIBUTOS) expect(a.niveis).toEqual(NIVEIS_FERRAMENTA.input_schema.properties[a.campo].properties!.nivel.enum)
  })

  it("só Época, Região e Dinamismo são categorias; os outros 12 são ordenados", () => {
    expect(NIVEIS_ATRIBUTOS.filter((a) => a.tipo === "categoria").map((a) => a.campo).sort()).toEqual([...NIVEIS_CATEGORICOS].sort())
    expect(NIVEIS_ATRIBUTOS.filter((a) => a.tipo === "ordenado")).toHaveLength(12)
  })

  it("os campos extras obrigatórios são os da ferramenta (listas de ids e protagonista)", () => {
    const extras = Object.fromEntries(NIVEIS_ATRIBUTOS.filter((a) => a.extras.length).map((a) => [a.campo, [...a.extras]]))
    expect(extras).toEqual({
      protagonista_marcante: ["protagonista", "conduz", "passiva"],
      opiniao_protagonista: ["elogio", "critica", "motivos_elogio", "motivos_critica"],
      arte: ["elogio", "critica"],
    })
  })

  it('a regra 18+ da versão única chama de explícito "O ato, pouco" ou acima', () => {
    expect(niveisExplicitosDeConteudoAdulto()).toEqual(["O ato, pouco", "Várias vezes", "O foco", "Só isso"])
  })
})

describe("Níveis · isolamento da produção", () => {
  it("a produção segue na v32", () => {
    expect(PROMPT_VERSION).toBe("v32")
  })

  // 🔴 Integração (decisão da curadora, 30/12/2026, alternativa B): o app LÊ os níveis por um dono só
  // (`lib/attributes/`). MONTAR um pedido pago dos Níveis tem também UM dono só, preparado e DESLIGADO
  // (`server/attributes/evaluate-levels.ts`, atrás de `NIVEIS_AVALIAR_NO_APP`). As travas do LOTE (`travas`)
  // seguem só do executor autorizado — nenhum arquivo do app as importa.
  const DONO_DO_PEDIDO = "server/attributes/evaluate-levels.ts"
  it("só lib/attributes/ e o dono do pedido importam os Níveis; pedido e mensagem só no dono; travas em ninguém", () => {
    const rastreados = execFileSync("git", ["ls-files", "app", "components", "server", "lib", "middleware.ts"], { encoding: "utf8" }).split("\n").filter(Boolean)
    const novos = execFileSync("git", ["ls-files", "--others", "--exclude-standard", "app", "components", "server", "lib"], { encoding: "utf8" }).split("\n").filter(Boolean)
    const fora = [...rastreados, ...novos].filter((f) => /\.(ts|tsx|mjs|js)$/.test(f) && !f.startsWith("lib/ai-evaluation/niveis/"))
    const importam = fora.filter((f) => /ai-evaluation\/niveis/.test(fs.readFileSync(f, "utf8")))
    expect(importam.filter((f) => !f.startsWith("lib/attributes/") && f !== DONO_DO_PEDIDO)).toEqual([])
    const pagos = fora.filter((f) => /ai-evaluation\/niveis\/(pedido|mensagem)/.test(fs.readFileSync(f, "utf8")))
    expect(pagos).toEqual([DONO_DO_PEDIDO])
    const travas = fora.filter((f) => /ai-evaluation\/niveis\/travas/.test(fs.readFileSync(f, "utf8")))
    expect(travas).toEqual([])
  })

  it("o dono do pedido recusa DESLIGADO antes de qualquer leitura ou chamada", () => {
    const src = fs.readFileSync(DONO_DO_PEDIDO, "utf8")
    const corpo = src.slice(src.indexOf("export async function evaluateWorkLevels"))
    const gate = corpo.search(/if \(!isLevelsAppEvaluationEnabled\(env\)\) return \{ kind: "disabled"/)
    expect(gate).toBeGreaterThan(-1)
    expect(gate).toBeLessThan(corpo.search(/assembleWorkEvaluationEvidence\(/))
    expect(gate).toBeLessThan(corpo.search(/deps\.callProvider\(/))
    expect(src).toMatch(/return env\[LEVELS_APP_FLAG\] === "ligado"/)
  })
})
