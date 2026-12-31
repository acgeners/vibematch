import { Sliders } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { AiProvenanceSeal } from "@/components/ui/ai-provenance"
import { AttributeLevelsGrid } from "@/components/titles/attribute-levels-grid"
import { EvaluateLevelsButton } from "@/components/titles/evaluate-levels-button"
import { GlossaryLink } from "@/components/guide/glossary-link"
import { WORK_ACTION_LABELS } from "@/lib/ui/work-action-labels"
import type { AttributeLevelItem } from "@/components/titles/attribute-levels-grid"
import { formatProvenanceWhen } from "@/lib/date-utils"
import {
  LEVEL_ATTRIBUTES,
  LEVEL_EVALUATION_MODEL,
  adultLevelFor,
  isLevelSealed,
  levelStep,
  levelsUsable,
  sealedLevelAttributes,
} from "@/lib/attributes/levels"
import type { WorkLevels } from "@/lib/attributes/levels"

/**
 * "Atributos" na ficha — os 15 em NÍVEIS, da avaliação em vigor (mig 233). Server component.
 *
 * Obra PENDENTE (sem avaliação válida, ou com a estrutura de versões mudada desde ela) ganha um aviso
 * DISCRETO no lugar do cartão — e nada da v32: nem as notas, nem a faixa. As demais seções da ficha
 * (Alinhamento, Interesse, sua nota, status, tags) seguem iguais.
 *
 * Obra com duas versões: o Conteúdo Adulto é o da versão ATIVA; o da outra aparece no detalhe, exceto
 * na versão normal, onde a justificativa da adulta não é mostrada (a mesma régua do resto da ficha).
 */
const EVIDENCE_FLAG_TEXT: Record<string, string> = {
  evidencia_pode_estar_comprometida: "A evidência lida nesta avaliação pode estar desatualizada (poucas reviews, ou a obra mudou desde então).",
  conteudo_adulto_sem_classificacao: "A classificação das fontes não estava no texto que a IA leu: o Conteúdo Adulto pode subir numa próxima avaliação.",
  nota_com_zero_votos_no_prompt: "Uma nota externa sem votos foi lida como nota nesta avaliação.",
}

const dataCurta = (iso: string) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(iso))

export function AttributeLevelsCard({
  workId,
  workTitle,
  levels,
  editionState,
  activeEdition,
  hideOnNormal,
  evaluation = null,
  newReviewsSinceEvidence = null,
}: {
  workId: string
  workTitle: string
  levels: WorkLevels | null
  editionState: string | null
  activeEdition: "normal" | "r18" | null
  /** Texto que cita conteúdo sexual explícito não aparece na versão normal (régua da ficha). */
  hideOnNormal: (text: string | null | undefined) => boolean
  /**
   * Presente só para a curadoria COM a avaliação pelo app ligada (`NIVEIS_AVALIAR_NO_APP`): o custo aproximado que o
   * botão mostra e o teto que o clique confirma (`levelsAppEvaluationCost`). Ausente, o botão não existe.
   */
  evaluation?: { approxUsd: number; ceilingUsd: number } | null
  /** Reviews úteis que entraram depois da data da evidência da avaliação em vigor (`null` = sem avaliação). */
  newReviewsSinceEvidence?: number | null
}) {
  const motivoPendente = !levels
    ? "Esta obra ainda não tem a avaliação nova dos atributos. A Nota Prevista e a Chance aparecem quando ela for avaliada."
    : !levelsUsable(levels, editionState).ok
      ? "A obra passou a ter (ou deixou de ter) duas versões depois da avaliação dos atributos: ela será avaliada de novo. Até lá, fica sem Nota Prevista e sem Chance."
      : null

  if (motivoPendente) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center gap-2">
            <Sliders className="h-4.5 w-4.5 text-muted-foreground" />
            <CardTitle className="text-base font-bold text-foreground">Atributos</CardTitle>
            <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">avaliação pendente</span>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">{motivoPendente}</p>
          {evaluation && (
            // Com avaliação (a estrutura de versões mudou desde ela) é REavaliação; sem nenhuma, a 1ª.
            <EvaluateLevelsButton
              workId={workId}
              workTitle={workTitle}
              evaluated={levels != null}
              label={levels ? WORK_ACTION_LABELS.reevaluate : WORK_ACTION_LABELS.evaluate}
              {...evaluation}
            />
          )}
        </CardContent>
      </Card>
    )
  }

  const w = levels!
  const sealed = sealedLevelAttributes()
  const items: AttributeLevelItem[] = []
  const detalhes: React.ReactNode[] = []
  for (const a of LEVEL_ATTRIBUTES) {
    const selado = isLevelSealed(a.campo, sealed)
    const v = a.campo === "conteudo_adulto" ? adultLevelFor(w, w.twoVersions ? activeEdition ?? "normal" : null) : w.attrs[a.campo]
    if (!v) continue
    const step = selado ? null : levelStep(a.campo, v.level)
    items.push({
      campo: a.campo,
      nome: a.nome,
      nivel: selado ? null : v.level,
      posicao: step?.position ?? null,
      total: step?.total ?? null,
      categoria: a.tipo === "categoria",
      baixaConfianca: selado ? false : v.lowConfidence,
      selado,
    })
    if (selado) {
      detalhes.push(
        <div key={a.campo} className="space-y-1.5">
          <p className="text-sm font-semibold text-foreground">{a.nome}</p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Este atributo está sob lacre de exibição até a validação da curadoria. Ele já entra no cálculo da Nota Prevista;
            só não é mostrado.
          </p>
        </div>,
      )
      continue
    }
    const texto = hideOnNormal(v.justification) ? null : v.justification
    const outra = a.campo === "conteudo_adulto" && w.twoVersions
      ? adultLevelFor(w, (activeEdition ?? "normal") === "normal" ? "r18" : "normal")
      : null
    detalhes.push(
      <div key={a.campo} className="flex flex-col gap-2.5">
        <div className="hidden items-baseline justify-between gap-2 @2xl:flex">
          <p className="text-sm font-semibold text-foreground">{a.nome}</p>
          <p className="text-sm font-bold text-foreground">{v.level}</p>
        </div>
        {/* A escala inteira, com o nível marcado: diz o que há acima e abaixo sem número nenhum. */}
        <ol className="flex flex-wrap gap-1" aria-label={`Níveis de ${a.nome}`}>
          {a.niveis.map((n) => (
            <li
              key={n}
              className={
                n === v.level
                  ? "rounded border border-foreground/40 bg-foreground/10 px-1.5 py-0.5 text-[11px] font-semibold text-foreground"
                  : "rounded border border-border/60 px-1.5 py-0.5 text-[11px] text-muted-foreground"
              }
            >
              {n}
            </li>
          ))}
        </ol>
        {w.twoVersions && a.campo === "conteudo_adulto" && (
          <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">
            {(activeEdition ?? "normal") === "normal" ? "Versão normal" : "Versão R18"}
            {outra ? ` · a ${(activeEdition ?? "normal") === "normal" ? "versão R18" : "versão normal"}: ${outra.level}` : ""}
          </p>
        )}
        {v.origin === "listas" && (
          <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">Nível pelas listas de elogios e críticas das reviews</p>
        )}
        {v.lowConfidence && (
          <p className="text-xs text-muted-foreground">A IA marcou baixa confiança: a evidência sobre este atributo é pouca ou se contradiz.</p>
        )}
        {texto ? (
          <p className="text-xs leading-relaxed text-muted-foreground">{texto}</p>
        ) : (
          v.justification && (
            <p className="text-xs leading-relaxed text-muted-foreground">A justificativa cita conteúdo sexual explícito, que é da versão R18.</p>
          )
        )}
      </div>,
    )
  }

  const avisos = w.evidenceFlags.map((f) => EVIDENCE_FLAG_TEXT[f]).filter(Boolean)
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Sliders className="h-4.5 w-4.5 text-muted-foreground" />
          <CardTitle className="text-base font-bold text-foreground">Atributos</CardTitle>
          <AiProvenanceSeal
            title="Atributos avaliados por IA (níveis)"
            model={LEVEL_EVALUATION_MODEL}
            promptVersion={w.promptVersion}
            at={w.evaluatedAt}
            extra={[
              { label: "Evidência de", value: dataCurta(w.evidenceAsOf) },
              { label: "Configuração", value: `${w.configId}` },
            ]}
            note="Reviews gravadas depois da data da evidência não foram lidas por esta avaliação."
          />
          {/* A porta do dicionário mora no cabeçalho do bloco que mostra os níveis (régua das portas). */}
          <span className="ml-auto">
            <GlossaryLink href="/guide/attributes">O que cada nível quer dizer</GlossaryLink>
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          Avaliado {formatProvenanceWhen(w.evaluatedAt)?.toLowerCase() ?? ""} · evidência de {dataCurta(w.evidenceAsOf)}
          {/* Informação, não alerta: reviews que a avaliação não viu (mesma régua de review útil do 💬). */}
          {newReviewsSinceEvidence != null && newReviewsSinceEvidence > 0 && (
            <> · +{newReviewsSinceEvidence} {newReviewsSinceEvidence === 1 ? "review útil" : "reviews úteis"} desde então</>
          )}
        </p>
      </CardHeader>
      <CardContent>
        {evaluation && (
          <div className="mb-3">
            <EvaluateLevelsButton workId={workId} workTitle={workTitle} evaluated label={WORK_ACTION_LABELS.reevaluate} {...evaluation} />
          </div>
        )}
        {w.summary && !hideOnNormal(w.summary) && (
          <p className="mb-4 border-b border-border/50 pb-3.5 whitespace-pre-line text-sm leading-6 text-foreground/85">{w.summary}</p>
        )}
        <AttributeLevelsGrid items={items} detalhes={detalhes} />
        {avisos.length > 0 && (
          <ul className="mt-3 space-y-1 border-t border-border/40 pt-2.5">
            {avisos.map((t) => (
              <li key={t} className="text-[11.5px] leading-snug text-muted-foreground">{t}</li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
