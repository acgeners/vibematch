import { vi, describe, it, expect, afterEach } from "vitest"
import { render, screen, cleanup, fireEvent } from "@testing-library/react"
import { readFileSync } from "node:fs"
import { execSync } from "node:child_process"
import { join } from "node:path"

vi.mock("server-only", () => ({}))
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }))

import { compareLevelsStatus, displayedExpected, resolvePreLevelsExpected, withPreLevelsExpected } from "@/lib/ranking/pre-levels-expected"
import { WorkExpectedBadge } from "@/components/titles/work-expected-badge"
import { isMissingPreLevelsTable } from "@/server/queries/pre-levels-expected"
import { LEVELS_STATUS_PARAM, parseLevelsStatus } from "@/lib/attributes/level-filters"
import {
  TIER_MODE_COLUMN_KEYS,
  WORK_TABLE_COLUMNS,
  getDefaultWorkColumnConfig,
  normalizeWorkColumnConfig,
} from "@/components/titles/work-table-config"
import { LevelsStatusCell, PreLevelsExpectedFrame } from "@/components/ranking/levels-status-cell"
import { WorkStatePanel } from "@/components/titles/work-state-panel"
import type { WorkStatePanelProps } from "@/components/titles/work-state-panel"
import { PendingLevelsNote } from "@/components/ranking/pending-levels-note"
import { LevelFilterControls } from "@/components/ranking/level-filter-controls"

/**
 * Obras SEM a avaliação nova dos atributos (decisões da curadora, 31/12/2026; tudo temporário):
 *  · no /ranking elas entram na lista com a Nota Prevista ANTERIOR (foto de 31/12), marcada, e ordenam
 *    com as demais — é por esse número que ela escolhe o que avaliar primeiro; desde 01/01/2027 também no
 *    Catálogo e nos Favoritos, com o número tirado da entry que ordenou;
 *  · a coluna "Atrib." diz se a obra já foi avaliada (✓) ou não (vazia), no Catálogo, Favoritos e Ranking;
 *  · o filtro "Avaliação dos atributos" (?atrib=) separa as duas;
 *  · a página da obra ganha um chip azul no painel do topo.
 */

afterEach(cleanup)
// O Slider do Radix (filtros por nível) mede o próprio tamanho; o jsdom não tem ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver
const ler = (rel: string) => readFileSync(join(process.cwd(), rel), "utf-8")

describe("a Nota Prevista anterior só vale para obra PENDENTE e sem número vivo", () => {
  const foto = { expected_score: 7.6, scoring_contract: "s9-fantasy-b-edicao-v2" }

  it("pendente, sem Prevista viva, com foto ⇒ a foto, marcada", () => {
    expect(resolvePreLevelsExpected({ hasLevels: false, ownExpected: null, photo: foto, isMixed: false, edition: null })).toEqual({
      expected: 7.6,
      preLevels: true,
    })
  })

  it("avaliada nunca mostra a foto — nem com a linha viva vazia (aí é 'aguarda recálculo')", () => {
    expect(resolvePreLevelsExpected({ hasLevels: true, ownExpected: null, photo: foto, isMixed: false, edition: null })).toEqual({
      expected: null,
      preLevels: false,
    })
  })

  it("Prevista viva vence a foto", () => {
    expect(resolvePreLevelsExpected({ hasLevels: false, ownExpected: 8.1, photo: foto, isMixed: false, edition: null })).toEqual({
      expected: 8.1,
      preLevels: false,
    })
  })

  it("sem foto ⇒ sem número (e sem marca)", () => {
    expect(resolvePreLevelsExpected({ hasLevels: false, ownExpected: null, photo: undefined, isMixed: false, edition: null })).toEqual({
      expected: null,
      preLevels: false,
    })
  })

  it("obra mixed: a previsão da EDIÇÃO de contexto, nunca a da outra", () => {
    const mixed = {
      expected_score: 7.0,
      scoring_contract: "s9-fantasy-b-edicao-v2",
      expected_by_edition: { normal: { expected_score: 6.4 }, r18: { expected_score: 8.2 } },
    }
    expect(resolvePreLevelsExpected({ hasLevels: false, ownExpected: null, photo: mixed, isMixed: true, edition: "r18" }).expected).toBe(8.2)
    expect(resolvePreLevelsExpected({ hasLevels: false, ownExpected: null, photo: mixed, isMixed: true, edition: "normal" }).expected).toBe(6.4)
    // contrato que não grava previsão por edição: a nota misturada não serve para nenhuma das duas
    const semEdicao = { ...mixed, scoring_contract: "s9-fantasy-b-v1" }
    expect(resolvePreLevelsExpected({ hasLevels: false, ownExpected: null, photo: semEdicao, isMixed: true, edition: "r18" })).toEqual({
      expected: null,
      preLevels: false,
    })
  })
})

describe("ordenar pela coluna \"Atrib.\"", () => {
  const nova = { levelsEvaluatedAt: "2026-12-31T10:00:00Z" }
  const velha = { levelsEvaluatedAt: "2026-12-29T10:00:00Z" }
  const pend = { levelsEvaluatedAt: null }
  it("desc: a avaliação mais recente primeiro, pendentes no fim", () => {
    expect([pend, velha, nova].sort((a, b) => compareLevelsStatus(a, b, "desc"))).toEqual([nova, velha, pend])
  })
  it("asc: pendentes primeiro", () => {
    expect([nova, pend, velha].sort((a, b) => compareLevelsStatus(a, b, "asc"))).toEqual([pend, velha, nova])
  })
})

describe("a tabela da foto ainda não existe (código antes da migration 235)", () => {
  it("reconhece a tabela ausente pelas mensagens do PostgREST e do Postgres", () => {
    expect(isMissingPreLevelsTable("pre_levels_expected: Could not find the table 'public.pre_levels_expected' in the schema cache")).toBe(true)
    expect(isMissingPreLevelsTable('pre_levels_expected: relation "public.pre_levels_expected" does not exist')).toBe(true)
  })
  it("qualquer outro erro NÃO é engolido", () => {
    expect(isMissingPreLevelsTable("pre_levels_expected: canceling statement due to statement timeout")).toBe(false)
    expect(isMissingPreLevelsTable("works: Could not find the table 'public.works' in the schema cache")).toBe(false)
  })
})

describe("o parâmetro ?atrib=", () => {
  it("avaliadas · pendentes · qualquer outro valor é ignorado", () => {
    const get = (v: string | null) => (k: string) => (k === LEVELS_STATUS_PARAM ? v : null)
    expect(parseLevelsStatus(get("avaliadas"))).toBe("evaluated")
    expect(parseLevelsStatus(get("pendentes"))).toBe("pending")
    expect(parseLevelsStatus(get("todas"))).toBeUndefined()
    expect(parseLevelsStatus(get(null))).toBeUndefined()
  })
})

describe("a coluna \"Atrib.\" no registro de colunas", () => {
  const chaves = WORK_TABLE_COLUMNS.map((c) => c.key)
  it("existe, logo antes da N. Prevista, e a coluna \"IA\" da v32 saiu", () => {
    expect(chaves).toContain("levels_status")
    expect(chaves).not.toContain("ai_status")
    const sem = chaves.filter((k) => k !== "levels_status")
    // a vizinha canônica seguinte é a N. Prevista
    expect(chaves[chaves.indexOf("levels_status") + 1]).toBe("expected_score")
    expect(sem.indexOf("expected_score")).toBeGreaterThan(-1)
  })
  it("visível por padrão no Catálogo, Favoritos e Ranking; oculta nas recomendações", () => {
    for (const ns of ["titles", "favorites", "ranking"] as const) {
      expect(getDefaultWorkColumnConfig(ns).hidden, ns).not.toContain("levels_status")
    }
    expect(getDefaultWorkColumnConfig("recommendations").hidden).toContain("levels_status")
  })
  it("entra no modo Agrupar do Ranking, antes da N. Prevista", () => {
    const i = TIER_MODE_COLUMN_KEYS.indexOf("levels_status" as (typeof TIER_MODE_COLUMN_KEYS)[number])
    expect(i).toBeGreaterThan(-1)
    expect(TIER_MODE_COLUMN_KEYS[i + 1]).toBe("expected_score")
  })
  it("config salvo que não conhece a coluna a recebe na posição CANÔNICA, não no fim", () => {
    const canonica = getDefaultWorkColumnConfig("titles").order
    const salvo = canonica.filter((k) => k !== "levels_status")
    expect(normalizeWorkColumnConfig({ order: salvo, hidden: [] }).order).toEqual(canonica)
    // ordem personalizada: entra logo depois da vizinha canônica anterior, onde quer que ela esteja
    const antes = canonica[canonica.indexOf("levels_status") - 1]
    const personalizada = [...salvo.filter((k) => k !== antes), antes]
    const n = normalizeWorkColumnConfig({ order: personalizada, hidden: [] }).order
    expect(n[n.indexOf(antes) + 1]).toBe("levels_status")
  })
})

describe("o que a tela desenha", () => {
  it("✓ com a data no tooltip quando avaliada; nada quando pendente", () => {
    const { container, rerender } = render(<LevelsStatusCell evaluatedAt="2026-12-30T12:00:00Z" />)
    const ok = screen.getByLabelText("Atributos avaliados")
    expect(ok.textContent).toBe("✓")
    expect(ok.getAttribute("title")).toMatch(/^Atributos avaliados em níveis/)
    rerender(<LevelsStatusCell evaluatedAt={null} />)
    expect(container.textContent).toBe("")
  })

  it("a nota anterior vem com a explicação", () => {
    render(<PreLevelsExpectedFrame><span>7.6</span></PreLevelsExpectedFrame>)
    expect(screen.getByTitle(/Nota Prevista anterior \(de 31\/12/)).toBeTruthy()
  })

  const BASE: WorkStatePanelProps = {
    reviews: { total: 10, sources: 3, digestN: 8, evalLabel: null, newSinceEval: false },
    dates: { created: null, refreshed: null, evaluated: null, reviews: null, tags: null },
    tagCount: 20,
    externalIds: {},
    pending: { verdictStale: false, neverEvaluated: false, noDigest: false },
  }
  it("página da obra pendente: chip azul no painel do topo, e o 'Nada pendente' some", () => {
    render(<WorkStatePanel {...BASE} pending={{ ...BASE.pending, levelsPending: true }} />)
    expect(screen.getByText("Atributos: avaliação pendente")).toBeTruthy()
    expect(screen.queryByText("Nada pendente")).toBeNull()
  })
  it("obra avaliada: nenhum chip novo", () => {
    render(<WorkStatePanel {...BASE} />)
    expect(screen.queryByText("Atributos: avaliação pendente")).toBeNull()
    expect(screen.getByText("Nada pendente")).toBeTruthy()
  })

  it("a frase acima do Ranking diz que a Prevista das pendentes é a anterior", () => {
    render(<PendingLevelsNote meta={{ pendingInList: 260, pendingWithPreLevels: 260 }} ordersByPrediction={false} />)
    expect(screen.getByText(/a N\. Prevista delas é a anterior \(de 31\/12/)).toBeTruthy()
  })
  it("fora do Ranking a frase de sempre", () => {
    render(<PendingLevelsNote meta={{ pendingInList: 515 }} ordersByPrediction />)
    expect(screen.getByText(/sem Nota Prevista e sem Chance, por isso aparecem no fim/)).toBeTruthy()
  })
})

describe("o filtro \"Avaliação dos atributos\" no painel", () => {
  const params = (v: string | null) => ({ get: (k: string) => (k === LEVELS_STATUS_PARAM ? v : null) })
  it("grava ?atrib= no rascunho, e \"Todas\" limpa", () => {
    const updateParams = vi.fn()
    render(<LevelFilterControls searchParams={params(null)} updateParams={updateParams} />)
    fireEvent.click(screen.getByRole("button", { name: "Pendentes" }))
    expect(updateParams).toHaveBeenLastCalledWith({ [LEVELS_STATUS_PARAM]: "pendentes" })
    fireEvent.click(screen.getByRole("button", { name: "Todas" }))
    expect(updateParams).toHaveBeenLastCalledWith({ [LEVELS_STATUS_PARAM]: null })
  })
  it("com \"Pendentes\", os filtros por nível ficam desligados (pendente não tem nível)", () => {
    const { container } = render(<LevelFilterControls searchParams={params("pendentes")} updateParams={() => {}} />)
    expect(screen.getByRole("button", { name: "Pendentes" }).getAttribute("aria-pressed")).toBe("true")
    expect(container.querySelector('[aria-disabled="true"]')).toBeTruthy()
    expect(screen.getByText(/ficam desligados enquanto/)).toBeTruthy()
  })
})

describe("quem pede a Nota Prevista anterior", () => {
  it("Ranking, Catálogo e Favoritos (decisão de 01/01/2027) — e só eles", () => {
    const arquivos = execSync("git ls-files app server components lib", { encoding: "utf-8" })
      .split("\n")
      .filter((f) => /\.(ts|tsx)$/.test(f))
    const pedem = arquivos.filter((f) => /preLevelsExpected:\s*true/.test(ler(f)))
    expect(pedem.sort()).toEqual(["app/catalog/page.tsx", "app/favorites/[listId]/page.tsx", "app/ranking/page.tsx"])
  })
  it("Catálogo e Favoritos mesclam a foto da entry que ORDENOU, nunca de uma 2ª leitura", () => {
    for (const f of ["app/catalog/page.tsx", "app/favorites/[listId]/page.tsx"]) {
      const src = ler(f)
      expect(src, f).toMatch(/withPreLevelsExpected\(/)
      expect(src, f).not.toMatch(/getPreLevelsExpected/)
    }
  })
  it("getRanking decide pela regra única (resolvePreLevelsExpected), nunca por uma 2ª cópia", () => {
    const src = ler("server/queries/ranking.ts")
    expect(src).toMatch(/resolvePreLevelsExpected\(/)
    expect(src).toMatch(/expectedScore: pre\.expected/)
  })
})

describe("Catálogo e Favoritos: a nota anterior na tabela", () => {
  const live = (expected_score: number | null) => ({ expected_score, expected_is_stub: false }) as never
  it("mescla só nas obras que a regra marcou, com o número da entry", () => {
    const works = [{ id: "a" }, { id: "b" }, { id: "c" }]
    const out = withPreLevelsExpected(works, [
      { workId: "a", expectedScore: 7.4, expectedPreLevels: true },
      { workId: "b", expectedScore: 8.1, expectedPreLevels: false },
    ])
    expect(out.map((w) => w.expected_pre_levels ?? null)).toEqual([7.4, null, null])
  })
  it("sem nenhuma marcada, devolve as mesmas linhas", () => {
    const works = [{ id: "a" }]
    expect(withPreLevelsExpected(works, [{ workId: "a", expectedScore: 8, expectedPreLevels: false }])).toBe(works)
  })
  it("o número exibido: a anterior marcada; senão a viva; senão nada", () => {
    expect(displayedExpected({ calculated_scores: live(null), expected_pre_levels: 7.4 })).toEqual({ score: 7.4, preLevels: true })
    expect(displayedExpected({ calculated_scores: live(8.2) })).toEqual({ score: 8.2, preLevels: false })
    expect(displayedExpected({ calculated_scores: null })).toEqual({ score: null, preLevels: false })
  })
  it("a célula desenha a anterior com a moldura tracejada e a explicação", () => {
    const { container } = render(<WorkExpectedBadge work={{ calculated_scores: live(null), expected_pre_levels: 7.4 }} thresholds={null} />)
    expect(screen.getByTitle(/Nota Prevista anterior \(de 31\/12/)).toBeTruthy()
    expect(container.textContent).toContain("7.4")
  })
  it("a Prevista viva sai sem moldura", () => {
    const { container } = render(<WorkExpectedBadge work={{ calculated_scores: live(8.2) }} thresholds={null} />)
    expect(screen.queryByTitle(/Nota Prevista anterior/)).toBeNull()
    expect(container.textContent).toContain("8.2")
  })
})
