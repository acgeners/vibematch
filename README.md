# SatorIA

> Seu catálogo de manhwas e mangás com uma IA que aprende o seu gosto e prevê o que você vai amar ler.

Aplicação Next.js que cataloga obras, junta dados de 9 fontes externas e usa o Claude para dar a cada
obra uma nota em 11 atributos (romance, drama, protagonista…). Com as notas que cada pessoa dá às obras
que leu, um modelo de regressão aprende o peso de cada atributo para ela e prevê a nota das que ela não
leu: a **Nota Prevista**. A previsão alimenta o ranking, a lista de leitura e as recomendações.

Projeto pessoal, em uso, publicado em [satoria.fly.dev](https://satoria.fly.dev).

## O que o app faz

- **Catálogo compartilhado, estado pessoal.** Obras, notas de atributo e reviews são iguais para todos;
  status de leitura, notas, listas e previsões são de cada conta.
- **Previsão de gosto.** A Nota Prevista liga quando a pessoa tem 20 notas. Antes disso, as listas
  ordenam pelo Alinhamento (tags da obra × tags que a pessoa ama ou evita).
- **Leitura e descoberta.** Ranking com filtros e comparador, acompanhamento de capítulos, lista
  pessoal por status, recomendações e chat com a IA, importação de listas do MyAnimeList, MangaUpdates,
  Anime-Planet e AniList.
- **Curadoria.** Um console (`/curation`) para avaliar obras com IA, vincular fontes e atender pedidos
  dos leitores.

## Stack

- **Next.js 16** (App Router, Turbopack), React 19, TypeScript, Tailwind 4, Radix UI.
- **Supabase**: Postgres (com pgvector e pg_trgm) e Supabase Auth (Google ou e-mail e senha). Todo
  acesso ao banco é feito no servidor; as tabelas pessoais têm RLS por usuário.
- **Claude** (`@anthropic-ai/sdk`): avaliação dos atributos, perfil de gosto, recomendações e sínteses
  das reviews. **OpenAI** só para embeddings ("obras parecidas").
- **Fontes externas**: AniList, MangaUpdates, ComicK, Kitsu, MyAnimeList, MangaDex, Anime-Planet,
  Mangago e Comix. Mangago, Anime-Planet e ComicK exigem um desvio do Cloudflare: o sidecar
  [`services/comix-render`](services/comix-render/README.md) (Playwright) e o FlareSolverr (Docker).
  Sem eles, essas fontes ficam de fora.
- **Vitest**: mais de 6 mil testes, entre unidade, render de componente e testes de arquitetura que
  varrem o código atrás de regras violadas.
- **Deploy**: imagem Docker `output: "standalone"` no Fly.io.

## Rodando localmente

```bash
npm install
# crie .env.local com as variáveis abaixo
npm run dev        # http://localhost:3001 (porta 3001, não 3000)
```

| Variável | Para quê |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Conexão e login do Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Acesso do servidor ao catálogo e às tarefas sem sessão |
| `ANTHROPIC_API_KEY` | Chamadas ao Claude |
| `OPENAI_API_KEY` | Embeddings |
| `MAL_CLIENT_ID` | Metadados do MyAnimeList (opcional, recomendado; ver abaixo) |
| `COMIX_RENDER_URL`, `FLARESOLVERR_URL` | Desvio do Cloudflare (opcionais) |

Não há `.env.example` no repositório: todo arquivo `.env*` fica fora do git. Credenciais usadas só por
scripts (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`) não devem chegar ao servidor; o `npm start`
as retira do ambiente.

Dois cuidados ao rodar contra o Supabase da nuvem:

- **Cota de tráfego.** O plano gratuito tem 5 GB de saída por ciclo, e um servidor de desenvolvimento
  ligado contra a nuvem consome dela.
- **Chamadas pagas e recálculo** só rodam de um checkout limpo na ponta do `origin/main`. Numa branch
  ou com alterações locais, o app recusa e diz por quê.

### `MAL_CLIENT_ID` — MyAnimeList

Os metadados do MAL (nota, votos, capítulos, status, sinopse) vêm da API oficial v2, que exige um Client
ID no header `X-MAL-CLIENT-ID`. Registre um app em
[myanimelist.net/apiconfig](https://myanimelist.net/apiconfig) (grátis; tipo `other`) e ponha só o
**Client ID** em `MAL_CLIENT_ID`. O Client Secret não vai no `.env`: ele serve ao login OAuth de usuário,
que o app não usa.

Sem a variável, o MAL some da busca e da média das plataformas sem avisar. Ele costuma ser a fonte com
mais votos, então a Nota Prevista sente a falta.

## Comandos

```bash
npm run dev              # servidor de desenvolvimento em http://localhost:3001
npm run build            # build de produção
npm start                # servidor de produção (standalone); não use `next start`
npm run test             # vitest, todos os testes
npm run lint             # eslint
npm run sync-constants   # regenera as constantes a partir do banco (requer SUPABASE_SERVICE_ROLE_KEY)
npm run deploy           # publica o origin/main no Fly e roda os testes de fumaça
npm run smoke            # testes de fumaça contra a produção (HTTP e navegador)
npm run backup           # dump de todas as tabelas e do schema em .backups/
npm run backup:conferir  # confere os backups em disco (só leitura)
npm run clean            # apaga o cache do Next (.next, .turbo)
```

`sync-constants` sobrescreve os arquivos gerados listados no [CLAUDE.md](CLAUDE.md); nunca os edite à
mão. O banco não tem backup do provedor: rode `npm run backup` antes de qualquer mudança grande.

## Estrutura

```
app/                  rotas (server components por padrão)
components/           componentes React ("use client" nas folhas interativas)
server/actions/       funções "use server"; cada uma é um endpoint público e confere sessão e papel
server/queries/       leituras do banco, só no servidor
lib/                  regras: calculations, ml, ai-evaluation, ai-recommendation, external, ui…
services/comix-render sidecar Playwright do desvio do Cloudflare
scripts/              manutenção, backup, deploy e correção de dados
supabase/migrations/  histórico de migrations SQL
tests/                testes Vitest
```

## Documentação

- [BACKLOG-ATUAL.md](BACKLOG-ATUAL.md): o que está aberto, com data e origem de cada item.
- [CLAUDE.md](CLAUDE.md): referência técnica e as regras de cada parte do sistema.
- [DEPLOY-FLY.md](DEPLOY-FLY.md): guia de deploy no Fly.io (escrito em 07/2026; o caminho atual é
  `npm run deploy`).
- [MAPA-DADOS-E-ROADMAP.md](MAPA-DADOS-E-ROADMAP.md): diagrama de como os dados e as notas derivam uns
  dos outros (o status dele é de 06/2026).

Os documentos datados da raiz (`STATUS-*`, `PLANO-*`, `AUDIT_REPORT*`, `PROMPT-PROXIMA-SESSAO*`) são
registro histórico; o que está aberto hoje vive no backlog.
