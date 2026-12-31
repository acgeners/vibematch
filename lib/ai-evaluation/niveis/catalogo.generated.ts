// GERADO por scripts/niveis/gerar-catalogo.ts a partir da ferramenta e do sistema congelados (não edite à mão).
// Sistema 85221d83d4b1218c6fc3ad193d5cd8e9bfe65a18ec0e72f70c5cc625a6fa9caf · ferramenta b2d4f2315f60316dbc4c3bae6b7e7d4e843d2375a36cda0f100e341a8613ec9e.
// Só os dados do catálogo: sem o texto do prompt, para poder ir ao navegador.

import type { NiveisAtributo } from "@/lib/ai-evaluation/niveis/atributos-nomes"

export const NIVEIS_CATALOGO: readonly NiveisAtributo[] = [
  {
    "campo": "romance",
    "nome": "Romance",
    "tipo": "ordenado",
    "niveis": [
      "Ausente",
      "Pouco",
      "Moderado",
      "Forte",
      "Central"
    ],
    "extras": [],
    "secao": 1
  },
  {
    "campo": "dinamica",
    "nome": "Dinâmica entre protagonistas",
    "tipo": "ordenado",
    "niveis": [
      "Destrutiva",
      "Conflituosa",
      "Saudável",
      "Parceria"
    ],
    "extras": [],
    "secao": 2
  },
  {
    "campo": "conteudo_adulto",
    "nome": "Conteúdo Adulto",
    "tipo": "ordenado",
    "niveis": [
      "Nada",
      "Beijo ou insinuação",
      "Preliminares ou ato fora de cena",
      "O ato, pouco",
      "Várias vezes",
      "O foco",
      "Só isso"
    ],
    "extras": [],
    "secao": 3
  },
  {
    "campo": "humor",
    "nome": "Humor",
    "tipo": "ordenado",
    "niveis": [
      "Nenhum",
      "Pouco",
      "Moderado",
      "Frequente",
      "Dominante"
    ],
    "extras": [],
    "secao": 4
  },
  {
    "campo": "drama",
    "nome": "Drama",
    "tipo": "ordenado",
    "niveis": [
      "Nenhum",
      "Raso",
      "Moderado",
      "Profundo em parte",
      "Profundo"
    ],
    "extras": [],
    "secao": 5
  },
  {
    "campo": "tragedia",
    "nome": "Tragédia",
    "tipo": "ordenado",
    "niveis": [
      "Ausente",
      "Secundária",
      "Marcante"
    ],
    "extras": [],
    "secao": 6
  },
  {
    "campo": "angustia",
    "nome": "Angústia",
    "tipo": "ordenado",
    "niveis": [
      "Leve",
      "Leve com peso pontual",
      "Equilibrado",
      "Pesado",
      "Sombrio"
    ],
    "extras": [],
    "secao": 7
  },
  {
    "campo": "epoca",
    "nome": "Época",
    "tipo": "categoria",
    "niveis": [
      "Passado",
      "Presente",
      "Futuro"
    ],
    "extras": [],
    "secao": 8
  },
  {
    "campo": "regiao",
    "nome": "Região",
    "tipo": "categoria",
    "niveis": [
      "Europa/Ocidente",
      "Leste da Ásia",
      "Oriente Médio",
      "Outra"
    ],
    "extras": [],
    "secao": 9
  },
  {
    "campo": "fantasia",
    "nome": "Fantasia",
    "tipo": "ordenado",
    "niveis": [
      "Ausente",
      "Passageiro",
      "Discreto",
      "Secundário",
      "Central"
    ],
    "extras": [],
    "secao": 10
  },
  {
    "campo": "ficcao_cientifica",
    "nome": "Ficção científica",
    "tipo": "ordenado",
    "niveis": [
      "Ausente",
      "Passageiro",
      "Discreto",
      "Secundário",
      "Central"
    ],
    "extras": [],
    "secao": 11
  },
  {
    "campo": "dinamismo",
    "nome": "Dinamismo",
    "tipo": "categoria",
    "niveis": [
      "Convivência e relações",
      "Intriga e estratégia",
      "Objetivos e jornadas",
      "Desafios estruturantes"
    ],
    "extras": [],
    "secao": 12
  },
  {
    "campo": "protagonista_marcante",
    "nome": "Protagonista Marcante",
    "tipo": "ordenado",
    "niveis": [
      "Apagada",
      "Divide a condução",
      "Marcante"
    ],
    "extras": [
      "protagonista",
      "conduz",
      "passiva"
    ],
    "secao": 13
  },
  {
    "campo": "opiniao_protagonista",
    "nome": "Opinião sobre a protagonista",
    "tipo": "ordenado",
    "niveis": [
      "Criticada",
      "Sem consenso",
      "Elogiada"
    ],
    "extras": [
      "elogio",
      "critica",
      "motivos_elogio",
      "motivos_critica"
    ],
    "secao": 14
  },
  {
    "campo": "arte",
    "nome": "Arte",
    "tipo": "ordenado",
    "niveis": [
      "Fraca",
      "Ok",
      "Boa",
      "Muito boa"
    ],
    "extras": [
      "elogio",
      "critica"
    ],
    "secao": 15
  }
]
