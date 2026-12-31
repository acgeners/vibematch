import Link from "next/link"
import { BookOpenText } from "lucide-react"
import { Header } from "@/components/layout/header"
import { AttributeIndex } from "@/components/guide/attribute-index"
import { BackToTop } from "@/components/guide/back-to-top"
import { buildLevelDefinitions } from "@/lib/attributes/definitions"
import { LEVEL_PRECISION, PRECISION_LABEL } from "@/lib/attributes/precision"
import { isLevelSealed, sealedLevelAttributes } from "@/lib/attributes/levels"

export const dynamic = "force-dynamic"
export const metadata = { title: "Dicionário dos atributos" }

/**
 * O dicionário dos atributos EM NÍVEIS (mig 233, configuração B): o que cada atributo responde, o que cada
 * nível quer dizer e quão preciso o atributo é em geral.
 *
 * 🔴 Definições e níveis DERIVAM do sistema congelado (`lib/attributes/definitions.ts`) — a página responde o
 * que a IA leu ao escolher o nível; uma cópia em prosa divergiria em silêncio. A precisão é a tabela oficial
 * (`lib/attributes/precision.ts`), medida contra leituras humanas.
 * ⚠️ Atributo sob lacre não aparece (é a mesma régua da ficha, dos filtros e das colunas).
 */
const semNegrito = (s: string) => s.replace(/\*\*/g, "")

const ARTE_POR_ATRIBUTO: Record<string, string> = {
  romance: "romance",
  dinamica: "couple_dynamics",
  conteudo_adulto: "adult_content",
  humor: "humor",
  drama: "drama",
  tragedia: "tragedy",
  fantasia: "fantasy",
  protagonista_marcante: "protagonist",
}
const arte = (campo: string, px: 64 | 160) => (ARTE_POR_ATRIBUTO[campo] ? `/attributes/${ARTE_POR_ATRIBUTO[campo]}-${px}.webp` : null)

export default function DicionarioDeAtributosPage() {
  const sealed = sealedLevelAttributes()
  const entries = buildLevelDefinitions().filter((d) => !isLevelSealed(d.campo, sealed))

  return (
    <div className="mx-auto w-full max-w-5xl space-y-8">
      <Header
        icon={<BookOpenText />}
        title="Dicionário dos atributos"
        description="O que a IA descreve em cada obra: cada atributo recebe UM nível, escolhido pelo nome, lendo a sinopse, as tags e o que os leitores dizem nas reviews."
      />

      <AttributeIndex compact items={entries.map((e) => ({ slug: e.campo, name: e.nome, icon: null }))} />

      <section id="escala" className="space-y-3 scroll-mt-[calc(var(--top-nav-h)+15px)]">
        <h2 className="text-xl font-semibold tracking-tight">Como ler</h2>
        <ul className="max-w-[82ch] list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
          <li>
            <b className="font-semibold text-foreground">Os atributos descrevem a obra:</b> não são nota de qualidade, e
            mais não é melhor.
          </li>
          <li>
            <b className="font-semibold text-foreground">Ordenados</b> vão do primeiro ao último nível da tabela (a barra
            de degraus mostra onde a obra está). <b className="font-semibold text-foreground">Categorias</b> — Época,
            Região e Dinamismo — não têm ordem: uma não vale mais que outra.
          </li>
          <li>
            <b className="font-semibold text-foreground">Precisão</b> vale para o atributo em geral, medida contra
            leituras humanas. A <b className="font-semibold text-foreground">dúvida</b> da IA numa obra é outra marca: o
            &ldquo;?&rdquo; ao lado do nível.
          </li>
          <li>
            <b className="font-semibold text-foreground">Obra sem a avaliação nova</b> aparece como &ldquo;avaliação
            pendente&rdquo;, sem nível nenhum — nunca com um nível presumido.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        {entries.map((e, i) => {
          const prec = LEVEL_PRECISION[e.campo]
          const icone = arte(e.campo, 160)
          return (
            <article
              key={e.campo}
              id={e.campo}
              className={`grid scroll-mt-[calc(var(--top-nav-h)+15px)] gap-6 py-8 md:grid-cols-[160px_minmax(0,1fr)] md:gap-8 ${i > 0 ? "border-t border-border" : ""}`}
            >
              <div className="hidden md:block">
                {icone ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={icone} alt="" width={160} height={160} className="w-full max-w-[160px]" />
                ) : null}
              </div>
              <div className="min-w-0 space-y-4">
                <div className="sticky top-[var(--top-nav-h)] z-10 -mx-1 bg-background/95 px-1 py-1.5 backdrop-blur-sm">
                  <h2 className="text-2xl font-semibold tracking-tight">{e.nome}</h2>
                  <p className="text-xs text-muted-foreground">
                    {e.tipo === "categoria" ? "Categoria, sem ordem" : `${e.niveis.length} níveis, do primeiro ao último`}
                    {prec ? <> · precisão {PRECISION_LABEL[prec.classe]}</> : null}
                  </p>
                </div>
                <p className="max-w-[82ch] text-sm leading-relaxed">{semNegrito(e.pergunta)}</p>
                {prec && (
                  <p className="max-w-[82ch] rounded-r-lg border-l-[3px] border-border bg-muted/40 px-4 py-2.5 text-sm leading-relaxed text-muted-foreground">
                    <b className="font-semibold text-foreground">Precisão {PRECISION_LABEL[prec.classe]}:</b> {prec.texto}
                  </p>
                )}
                <div className="overflow-x-auto rounded-xl border border-border bg-card">
                  <table className="w-full border-collapse text-sm">
                    <tbody>
                      {e.niveis.map((n, j) => (
                        <tr key={n.nivel} className="border-b border-border/60 last:border-b-0">
                          <td className="w-[32%] whitespace-nowrap px-4 py-2.5 align-top font-semibold">
                            {e.tipo === "ordenado" && (
                              <span className="mr-2 inline-flex gap-0.5 align-middle" aria-hidden="true">
                                {e.niveis.map((_, k) => (
                                  <i key={k} className={`h-1.5 w-2 rounded-sm ${k <= j ? "bg-primary" : "bg-muted"}`} />
                                ))}
                              </span>
                            )}
                            {n.nivel}
                          </td>
                          <td className="px-4 py-2.5 text-muted-foreground">{semNegrito(n.quando)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </article>
          )
        })}
      </section>

      <p className="text-sm text-muted-foreground">
        Os números que a tela calcula a partir destes níveis — Nota Prevista, Chance, Alinhamento — estão em{" "}
        <Link href="/guide/scores" className="font-semibold text-primary hover:underline">
          Os números
        </Link>
        .
      </p>
      <BackToTop label="Ver os atributos" />
    </div>
  )
}
