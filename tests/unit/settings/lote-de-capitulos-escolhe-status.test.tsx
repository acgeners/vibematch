import { vi, describe, it, expect, beforeEach, afterEach } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }))
vi.mock("@/lib/chrome-refresh", () => ({ refreshChrome: vi.fn() }))
vi.mock("@/lib/use-refresh", () => ({ useRefresh: () => vi.fn() }))
const checkReadingUpdates = vi.hoisted(() =>
  vi.fn(async (ids: string[]) => ids.map((workId) => ({ workId, failed: false, statusApplied: null, hasNew: false }))),
)
vi.mock("@/server/actions/reading", () => ({ checkReadingUpdates }))

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { CatalogSyncPanel } from "@/components/settings/catalog-sync-panel"
import {
  NO_PUBLICATION_STATUS,
  catalogSyncStatusOptions,
  defaultCatalogSyncSelection,
  scopeCatalogSync,
} from "@/lib/catalog/catalog-sync-scope"
import type { CatalogSyncTarget } from "@/lib/catalog/catalog-sync-scope"
import { PUBLICATION_STATUSES_BY_ID } from "@/lib/constants/criteria"
import { getPublicationStatusIdByName } from "@/lib/constants/status-lookups"
import { TERMINAL_PUBLICATION_STATUSES } from "@/lib/external/publication-status-sync"
import { dismissTask, readTasks } from "@/lib/tasks-store"

/**
 * Pedido de 01/12/2026: escolher os status de publicação que entram no lote "Capítulos e status",
 * com concluídas e canceladas disponíveis (a fonte pode ter errado ao marcá-las).
 */

const id = (name: string) => getPublicationStatusIdByName(name) as number

// Na ordem do servidor: checadas há mais tempo primeiro.
const TARGETS: CatalogSyncTarget[] = [
  { id: "ong", title: "Em andamento", checkedAt: null, statusId: id("Ongoing") },
  { id: "cmp", title: "Concluída", checkedAt: null, statusId: id("Completed") },
  { id: "sem", title: "Sem status", checkedAt: "2026-10-01T00:00:00Z", statusId: null, checkedLongAgo: true },
  { id: "cxl", title: "Cancelada", checkedAt: "2026-10-02T00:00:00Z", statusId: id("Cancelled"), checkedLongAgo: true },
  { id: "hia", title: "Em hiato", checkedAt: "2026-11-30T00:00:00Z", statusId: id("Hiatus"), checkedLongAgo: false },
]

describe("a régua do recorte", () => {
  it("há uma opção por status da tabela, mais 'Sem status', e as terminais vêm por último", () => {
    const options = catalogSyncStatusOptions(TARGETS)
    expect(options).toHaveLength(Object.keys(PUBLICATION_STATUSES_BY_ID).length + 1)
    const firstTerminal = options.findIndex((o) => o.terminal)
    expect(options.slice(firstTerminal).every((o) => o.terminal)).toBe(true)
    expect(options.find((o) => o.key === NO_PUBLICATION_STATUS)?.count).toBe(1)
    expect(options.find((o) => o.key === id("Completed"))?.count).toBe(1)
  })

  it("'terminal' é a MESMA lista da regra de status, não uma cópia", () => {
    const terminais = catalogSyncStatusOptions([]).filter((o) => o.terminal).map((o) => o.label)
    expect(new Set(terminais)).toEqual(new Set(TERMINAL_PUBLICATION_STATUSES))
  })

  it("status que a tabela gerada ainda não conhece vira opção própria, nunca some", () => {
    const options = catalogSyncStatusOptions([{ id: "x", title: "X", checkedAt: null, statusId: 99 }])
    expect(options.find((o) => o.key === 99)?.count).toBe(1)
  })

  it("o padrão é andamento, hiato, desconhecido e sem status; concluídas e canceladas ficam desmarcadas", () => {
    const padrao = new Set(defaultCatalogSyncSelection())
    expect(padrao.has(NO_PUBLICATION_STATUS)).toBe(true)
    expect(padrao.has(id("Unknown"))).toBe(true)
    expect(padrao.has(id("Completed"))).toBe(false)
    expect(padrao.has(id("Cancelled"))).toBe(false)
  })

  it("recorta mantendo a ordem do servidor, e conta sobre o recorte", () => {
    const scope = scopeCatalogSync(TARGETS, new Set(defaultCatalogSyncSelection()))
    expect(scope.targets.map((t) => t.id)).toEqual(["ong", "sem", "hia"])
    expect(scope.neverChecked).toBe(1)
    expect(scope.checkedLongAgo).toBe(1)
  })
})

describe("o painel", () => {
  beforeEach(() => {
    checkReadingUpdates.mockClear()
  })
  afterEach(() => {
    for (const t of readTasks()) dismissTask(t.id)
    cleanup()
  })

  const rodar = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Verificar capítulos e status/ }))
    })
    await act(() => new Promise((r) => setTimeout(r, 0)))
    return checkReadingUpdates.mock.calls.flatMap((c) => c[0])
  }

  it("por padrão não roda nas concluídas nem nas canceladas", async () => {
    render(<CatalogSyncPanel accent="amber" overview={{ targets: TARGETS }} staleDays={7} available />)
    expect(await rodar()).toEqual(["ong", "sem", "hia"])
  })

  it("marcar Concluídas e Canceladas as inclui, na ordem da checagem mais antiga, e explica quem muda o status", async () => {
    render(<CatalogSyncPanel accent="amber" overview={{ targets: TARGETS }} staleDays={7} available />)
    expect(screen.queryByText(/só muda pelo MangaUpdates/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /Completed/ }))
    fireEvent.click(screen.getByRole("button", { name: /Cancelled/ }))
    expect(screen.getByText(/só muda pelo MangaUpdates/)).toBeTruthy()
    expect(await rodar()).toEqual(["ong", "cmp", "sem", "cxl", "hia"])
  })

  it("desmarcar um status o tira do lote, e 'Voltar ao padrão' o devolve", async () => {
    render(<CatalogSyncPanel accent="amber" overview={{ targets: TARGETS }} staleDays={7} available />)
    fireEvent.click(screen.getByRole("button", { name: /Ongoing/ }))
    expect(screen.getByRole("button", { name: /Ongoing/ }).getAttribute("aria-pressed")).toBe("false")
    fireEvent.click(screen.getByRole("button", { name: /Voltar ao padrão/ }))
    expect(screen.queryByRole("button", { name: /Voltar ao padrão/ })).toBeNull()
    expect(await rodar()).toEqual(["ong", "sem", "hia"])
  })

  it("sem nenhum status marcado, o botão fica desabilitado", () => {
    render(<CatalogSyncPanel accent="amber" overview={{ targets: TARGETS }} staleDays={7} available />)
    for (const name of [/Ongoing/, /Hiatus/, /Unknown/, /Sem status/]) {
      fireEvent.click(screen.getByRole("button", { name }))
    }
    const botao = screen.getByRole("button", { name: /Verificar capítulos e status/ }) as HTMLButtonElement
    expect(botao.disabled).toBe(true)
  })
})
