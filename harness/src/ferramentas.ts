import { Type } from '@earendil-works/pi-ai';
import {
  buscarNoAcervo,
  existeFonte,
  idDaFonte,
  lerFonte,
  lerIndiceRaiz,
  lerTema,
  listarTemas,
  slugTema,
  validarPedido,
  type TipoFonte,
} from './acervo.ts';
import { autorBloqueado, lerBloqueados } from './bloqueio.ts';
import type { Ferramenta, ResultadoFerramenta } from './ciclo.ts';
import { buscarArxiv, buscarCrossref, lerPagina, type Buscador, type CandidatoFonte } from './fontes.ts';
import { novoEstado, proporCandidato, type EstadoEstudo } from './pendentes.ts';
import { buscarWeb, URL_EXA } from './web.ts';

const MAX_PADRAO = 5;
const RESUMO_MAX = 700;
const TRECHOS_MAX = 600;

// O que as ferramentas precisam da sessão: a lista pendente, o terminal e o modo iniciante
export interface ContextoFerramentas {
  estado: EstadoEstudo;
  escrever: (t: string) => void;
  // Muda o modo de verdade e devolve o texto que volta ao modelo
  mudarIniciante: (ligado: boolean) => string;
}

function contextoVazio(): ContextoFerramentas {
  return { estado: novoEstado(), escrever: () => {}, mudarIniciante: (l) => `modo iniciante ${l ? 'ligado' : 'desligado'}` };
}

// A busca na web é uma ferramenta à parte: só entra na lista do modelo com a busca ligada
export function criarFerramentaWeb(pasta: string, buscar: Buscador, ctx: ContextoFerramentas): Ferramenta {
  return {
    definicao: {
      name: 'buscar_web',
      description:
        'Busca aulas, tutoriais, documentação e artigos na web, pela Exa. Devolve título, autor (ou "autor desconhecido"), link, data e trechos. ' +
        'Serve a assuntos de programação e de prática; pra pesquisa acadêmica prefira buscar_artigos. ' +
        'A consulta é mostrada à pessoa e sai da máquina, então escreva só o assunto, sem dado pessoal. Termos em inglês costumam render mais.',
      parameters: Type.Object({
        consulta: Type.String({ description: 'O assunto, em poucas palavras' }),
        max: Type.Optional(Type.Integer({ minimum: 1, maximum: 10, description: 'Resultados (padrão: 5)' })),
      }),
    },
    async executar(args) {
      const consulta = texto(args.consulta);
      if (!consulta) return erro('buscar_web: consulta vazia');
      const max = typeof args.max === 'number' ? args.max : MAX_PADRAO;
      // A pessoa vê o que sai antes de sair
      ctx.escrever(`    → enviando à Exa (${URL_EXA}): ${consulta}\n`);
      let achados;
      try {
        achados = await buscarWeb(consulta, max, buscar);
      } catch (e) {
        return erro(`buscar_web falhou: ${e instanceof Error ? e.message : String(e)}`);
      }
      const { mantidos, filtrados } = filtrarPorAutor(achados, (c) => (c.autor ? [c.autor] : []), lerBloqueados(pasta));
      avisarFiltro(ctx, pasta, filtrados, 'Exa');
      const linhas = mantidos.flatMap((c) => {
        let id: string;
        try {
          id = idDaFonte({ link: c.link });
        } catch {
          return [];
        }
        const trechos = c.trechos.length > TRECHOS_MAX ? c.trechos.slice(0, TRECHOS_MAX) + '…' : c.trechos;
        return [
          [
            `[${id}] ${c.titulo}`,
            `autor: ${c.autor ?? 'desconhecido (a Exa não informou; ao propor, deixe autores vazio)'}`,
            `link: ${c.link}${c.publicadoEm ? ` | em: ${c.publicadoEm}` : ''}`,
            `já no acervo: ${existeFonte(pasta, id) ? 'sim' : 'não'}`,
            `trechos: ${trechos || '(sem trechos)'}`,
          ].join('\n'),
        ];
      });
      const aviso = filtrados > 0 ? `\n\n(${filtrados} resultado(s) filtrado(s) por autor bloqueado)` : '';
      if (linhas.length === 0) return ok(`Nenhum resultado utilizável pra essa consulta.${aviso}`);
      return ok(`## Web (Exa): ${linhas.length} resultado(s)\n\n${linhas.join('\n\n')}${aviso}`);
    },
  };
}

function filtrarPorAutor<T>(itens: T[], autoresDe: (i: T) => string[], bloqueados: string[]): { mantidos: T[]; filtrados: number } {
  if (bloqueados.length === 0) return { mantidos: itens, filtrados: 0 };
  const mantidos = itens.filter((i) => autorBloqueado(autoresDe(i), bloqueados) === null);
  return { mantidos, filtrados: itens.length - mantidos.length };
}

// Só fala do filtro quando há alguém bloqueado; aí a pessoa vê até o zero
function avisarFiltro(ctx: ContextoFerramentas, pasta: string, filtrados: number, origem: string): void {
  const n = lerBloqueados(pasta).length;
  if (n === 0) return;
  ctx.escrever(`    filtro de autores bloqueados (${n} na lista), ${origem}: ${filtrados} resultado(s) filtrado(s)\n`);
}

// As ferramentas que o modelo recebe, presas a uma pasta de acervo e a um fetch (falso nos testes)
export function criarFerramentas(pasta: string, buscar: Buscador = fetch, ctx: ContextoFerramentas = contextoVazio()): Ferramenta[] {
  return [
    {
      definicao: {
        name: 'ler_indice',
        description:
          'Lê o acervo de fontes já guardadas. Sem tema, devolve o índice raiz (um tema por linha). ' +
          'Com tema, devolve a lista de fontes daquele tema na ordem sugerida de leitura. Use antes de buscar fora.',
        parameters: Type.Object({
          tema: Type.Optional(Type.String({ description: 'Nome ou slug do tema, como aparece no índice raiz. Omita pra ler o índice raiz.' })),
        }),
      },
      async executar(args) {
        const tema = texto(args.tema);
        if (!tema) {
          const raiz = lerIndiceRaiz(pasta);
          return ok(raiz ?? 'O acervo está vazio: nenhuma fonte guardada ainda.');
        }
        const conteudo = lerTema(pasta, tema);
        if (conteudo === null) {
          const temas = listarTemas(pasta);
          return erro(`Tema "${tema}" não existe no acervo. Temas existentes: ${temas.length ? temas.join(', ') : 'nenhum'}.`);
        }
        return ok(conteudo);
      },
    },
    {
      definicao: {
        name: 'ler_fonte',
        description: 'Lê a nota de uma fonte guardada no acervo (metadados, o que ela diz, pra que serve).',
        parameters: Type.Object({
          id: Type.String({ description: 'Id da fonte, por exemplo arxiv-2106.09685 ou doi-10.1145-3442188.3445922' }),
        }),
      },
      async executar(args) {
        const id = texto(args.id);
        const nota = lerFonte(pasta, id);
        return nota === null ? erro(`Fonte "${id}" não existe no acervo.`) : ok(nota);
      },
    },
    {
      definicao: {
        name: 'buscar_no_acervo',
        description:
          'Busca por texto nas notas do acervo (temas e fontes). Use quando os índices não apontarem o caminho.',
        parameters: Type.Object({
          consulta: Type.String({ description: 'Palavras a procurar, em português ou inglês' }),
        }),
      },
      async executar(args) {
        const achados = buscarNoAcervo(pasta, texto(args.consulta));
        if (achados.length === 0) return ok('Nada encontrado no acervo pra essa consulta.');
        return ok(
          achados
            .map((a) => [`${a.arquivo}: ${a.titulo}`, ...a.trechos.map((t) => `  ${t}`)].join('\n'))
            .join('\n\n'),
        );
      },
    },
    {
      definicao: {
        name: 'buscar_artigos',
        description:
          'Busca artigos acadêmicos no arXiv e no Crossref. Devolve título, autores, ano, link, resumo (quando existe) ' +
          'e o id que a fonte terá no acervo. Termos em inglês funcionam melhor.',
        parameters: Type.Object({
          termos: Type.String({ description: '2 a 6 palavras-chave, de preferência em inglês' }),
          fonte: Type.Optional(Type.String({ description: 'arxiv, crossref ou ambas (padrão: ambas)' })),
          max: Type.Optional(Type.Integer({ minimum: 1, maximum: 10, description: 'Resultados por fonte (padrão: 5)' })),
        }),
      },
      async executar(args) {
        const termos = texto(args.termos);
        const fonte = texto(args.fonte) || 'ambas';
        if (!['arxiv', 'crossref', 'ambas'].includes(fonte)) return erro(`fonte tem que ser arxiv, crossref ou ambas; veio "${fonte}"`);
        const max = typeof args.max === 'number' ? args.max : MAX_PADRAO;

        const bloqueados = lerBloqueados(pasta);
        const partes: string[] = [];
        let algumaDeuCerto = false;
        const buscas: [string, () => Promise<CandidatoFonte[]>][] = [];
        if (fonte !== 'crossref') buscas.push(['arXiv', () => buscarArxiv(termos, max, buscar)]);
        if (fonte !== 'arxiv') buscas.push(['Crossref', () => buscarCrossref(termos, max, buscar)]);
        for (const [nome, rodar] of buscas) {
          // Uma fonte fora do ar não derruba a outra; o erro vai no texto pro modelo e aparece no terminal
          try {
            const bruto = await rodar();
            algumaDeuCerto = true;
            const { mantidos: achados, filtrados } = filtrarPorAutor(bruto, (c) => c.autores, bloqueados);
            avisarFiltro(ctx, pasta, filtrados, nome);
            const aviso = filtrados > 0 ? ` (${filtrados} filtrado(s) por autor bloqueado)` : '';
            partes.push(`## ${nome}: ${achados.length} resultado(s)${aviso}\n\n` + achados.map((c) => formatarCandidato(c, pasta)).join('\n\n'));
          } catch (e) {
            partes.push(`## ${nome}: falhou (${e instanceof Error ? e.message : String(e)})`);
          }
        }
        return { texto: partes.join('\n\n'), erro: !algumaDeuCerto };
      },
    },
    {
      definicao: {
        name: 'ler_pagina',
        description: 'Lê o texto de uma página da web (HTML ou texto puro) por URL. Não lê PDF.',
        parameters: Type.Object({ url: Type.String({ description: 'URL completa, com https://' }) }),
      },
      async executar(args) {
        const p = await lerPagina(texto(args.url), buscar);
        const aviso = p.truncado ? '\n\n(texto cortado no limite de tamanho)' : '';
        return ok(`${p.titulo}\n${p.url}\n\n${p.texto}${aviso}`);
      },
    },
    {
      definicao: {
        name: 'propor_fonte',
        description:
          'Propõe uma fonte à pessoa, com tema, resumo e posição sugerida. Ela entra numa lista pendente numerada e NÃO vai ao acervo: ' +
          'só a pessoa aprova (comando /guardar) ou descarta (/descartar). Proponha toda fonte que você quiser citar. ' +
          'Se a fonte não trouxe autor, deixe autores vazio (a lista vazia é o jeito de dizer "não sei quem escreveu"), nunca invente. ' +
          'Proponha de novo a mesma fonte pra corrigir o que escreveu. Devolve o id: fonte aprovada vira [fonte:<id>], ' +
          'e no modo iniciante, enquanto pendente, cita-se como [candidata:<id>].',
        parameters: Type.Object({
          tipo: Type.Optional(Type.String({ description: 'artigo ou pagina (padrão: artigo). Tutorial, documentação e aula são pagina.' })),
          titulo: Type.String(),
          autores: Type.Array(Type.String(), { description: 'Vazio quando a fonte não informa o autor' }),
          ano: Type.Optional(Type.Integer({ description: 'Omita se não souber' })),
          link: Type.String({ description: 'Link da fonte (https://...)' }),
          doi: Type.Optional(Type.String()),
          arxiv: Type.Optional(Type.String({ description: 'Id do arXiv, por exemplo 2106.09685' })),
          tema: Type.String({ description: 'Nome do tema em português. Reuse um tema do índice quando couber.' }),
          descricao_tema: Type.Optional(Type.String({ description: 'Descrição curta do tema (uma linha), pro índice raiz' })),
          posicao: Type.Optional(Type.Integer({ minimum: 1, description: 'Posição na ordem de leitura do tema; 1 = ler primeiro. Omita pra pôr no fim.' })),
          o_que_diz: Type.String({ description: 'O que a fonte diz, em português, com suas palavras' }),
          pra_que_serve: Type.String({ description: 'Pra que ela serve a quem está estudando o tema (uma ou duas frases)' }),
        }),
      },
      async executar(args) {
        const tipoBruto = texto(args.tipo) || 'artigo';
        if (tipoBruto !== 'artigo' && tipoBruto !== 'pagina') return erro(`tipo tem que ser artigo ou pagina; veio "${tipoBruto}"`);
        const pedido = {
          tipo: tipoBruto as TipoFonte,
          titulo: texto(args.titulo),
          autores: Array.isArray(args.autores) ? args.autores.map(String) : [],
          ano: typeof args.ano === 'number' ? args.ano : null,
          link: texto(args.link),
          ...(texto(args.doi) ? { doi: texto(args.doi) } : {}),
          ...(texto(args.arxiv) ? { arxiv: texto(args.arxiv) } : {}),
          tema: texto(args.tema),
          ...(texto(args.descricao_tema) ? { descricaoTema: texto(args.descricao_tema) } : {}),
          ...(typeof args.posicao === 'number' ? { posicao: args.posicao } : {}),
          oQueDiz: texto(args.o_que_diz),
          praQueServe: texto(args.pra_que_serve),
        };
        validarPedido(pedido);
        slugTema(pedido.tema);
        const bloqueado = autorBloqueado(pedido.autores, lerBloqueados(pasta));
        if (bloqueado) return erro(`O autor "${bloqueado}" está bloqueado pela pessoa (bloqueados.md). Não proponha esta fonte.`);
        const { pendente, atualizado } = proporCandidato(pasta, ctx.estado, pedido);
        const aviso = pendente.autorDesconhecido ? ' Autor desconhecido: a pessoa terá de validar antes de guardar.' : '';
        return ok(
          `Candidato ${atualizado ? 'atualizado' : 'proposto'}: número ${pendente.n}, id ${pendente.id}. Ainda NÃO está no acervo: ` +
            `espera a aprovação da pessoa.${aviso}`,
        );
      },
    },
    {
      definicao: {
        name: 'modo_iniciante',
        description:
          'Liga ou desliga o modo iniciante. Ligue quando a pessoa disser que não sabe nada do assunto: ' +
          'você passa a responder já e propor as fontes depois. Desligue se ela pedir. A mudança é real e o terminal a mostra.',
        parameters: Type.Object({ ligado: Type.Boolean({ description: 'true liga, false desliga' }) }),
      },
      async executar(args) {
        if (typeof args.ligado !== 'boolean') return erro('modo_iniciante: "ligado" tem que ser true ou false');
        return ok(ctx.mudarIniciante(args.ligado));
      },
    },
  ];
}

function formatarCandidato(c: CandidatoFonte, pasta: string): string {
  const autores = c.autores.length > 3 ? `${c.autores.slice(0, 3).join(', ')} et al.` : c.autores.join(', ') || 'não informados';
  const ident = c.arxiv ? `arxiv: ${c.arxiv}` : c.doi ? `doi: ${c.doi}` : '';
  const resumo = c.resumo ? (c.resumo.length > RESUMO_MAX ? c.resumo.slice(0, RESUMO_MAX) + '…' : c.resumo) : '(a fonte não trouxe resumo)';
  return [
    `[${c.id}] ${c.titulo}${c.ano ? ` (${c.ano})` : ''}`,
    `autores: ${autores}`,
    `link: ${c.link}${ident ? ` | ${ident}` : ''}${c.publicadoEm ? ` | em: ${c.publicadoEm}` : ''}`,
    `já no acervo: ${existeFonte(pasta, c.id) ? 'sim' : 'não'}`,
    `resumo: ${resumo}`,
  ].join('\n');
}

function texto(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function ok(t: string): ResultadoFerramenta {
  return { texto: t, erro: false };
}

function erro(t: string): ResultadoFerramenta {
  return { texto: t, erro: true };
}
