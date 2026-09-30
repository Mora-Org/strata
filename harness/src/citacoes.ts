import { normalizar } from './acervo.ts';

// Contrato de citação: no texto, [fonte:<id>]; no fim, a seção "Fontes pra seguir" com os ids na ordem de leitura.
// No modo iniciante, candidata ainda não aprovada sai como [candidata:<id>] (só se estiver na lista pendente da sessão).
export interface Conferencia {
  aprovada: boolean;
  citadas: string[];
  listadas: string[];
  inexistentes: string[];
  // [candidata:<id>] achadas no texto e na seção final
  candidatas: string[];
  problemas: string[];
}

// O que o conferidor precisa saber da sessão pra aceitar candidata
export interface ContextoCandidatas {
  iniciante: boolean;
  pendente: (id: string) => boolean;
}

export const TITULO_SECAO = 'Fontes pra seguir';
export const FRASE_SEM_FONTE = 'Não achei fonte';

const MARCADOR = /\[fonte:\s*([^\]]+)\]/gi;
const MARCADOR_CANDIDATA = /\[candidata:\s*([^\]]+)\]/gi;
const SECAO = /^[#*_\s]*fontes pra seguir\b/;
const SEM_FONTE = /\bnao (achei|encontrei) (nenhuma )?fontes?\b/;
// O texto que cita candidata tem que dizer que ela ainda não foi aprovada
const NAO_APROVADA =
  /\b(ainda nao (foi|foram|esta|estao)?\s*aprovad|nao (foi|foram|esta|estao) (ainda )?aprovad|nao aprovad|aguarda(ndo|m)? (a )?(sua )?(aprovacao|validacao)|pendentes? de (aprovacao|validacao)|sem aprovacao)/;

export function conferirResposta(
  texto: string,
  existe: (id: string) => boolean,
  conhecimentoLigado: boolean,
  candidatas: ContextoCandidatas = { iniciante: false, pendente: () => false },
): Conferencia {
  const linhas = texto.split(/\r?\n/);
  const inicioSecao = linhas.findIndex((l) => SECAO.test(normalizar(l)));
  const corpo = inicioSecao >= 0 ? linhas.slice(0, inicioSecao).join('\n') : texto;
  const secao = inicioSecao >= 0 ? linhas.slice(inicioSecao + 1).join('\n') : '';

  const citadas = extrairIds(corpo);
  const listadas = extrairIds(secao);
  const todas = [...new Set([...citadas, ...listadas])];
  const inexistentes = todas.filter((id) => !existe(id));
  const citadasCandidatas = extrairCandidatas(corpo);
  const listadasCandidatas = extrairCandidatas(secao);
  const todasCandidatas = [...new Set([...citadasCandidatas, ...listadasCandidatas])];
  const problemas: string[] = [];

  for (const id of inexistentes) {
    problemas.push(
      `[fonte:${id}] não existe no acervo. Só entra no acervo o que a pessoa aprovou: tire a citação, ou proponha a fonte com propor_fonte e espere a aprovação.`,
    );
  }
  for (const id of todasCandidatas) {
    if (!candidatas.iniciante) {
      problemas.push(`[candidata:${id}] só vale com o modo iniciante ligado. Cite só fonte aprovada, como [fonte:<id>].`);
    } else if (!candidatas.pendente(id)) {
      problemas.push(`[candidata:${id}] não está na lista de candidatas pendentes da sessão. Proponha a fonte com propor_fonte antes de citar.`);
    }
  }
  if (todasCandidatas.length > 0 && !NAO_APROVADA.test(normalizar(texto))) {
    problemas.push('O texto cita candidata e precisa dizer que ela ainda não foi aprovada pela pessoa.');
  }
  // Seção vazia só é problema quando o texto cita fonte: "Não achei fonte" com a seção vazia é resposta certa
  const citouAlgo = citadas.length > 0 || citadasCandidatas.length > 0;
  const listouAlgo = listadas.length > 0 || listadasCandidatas.length > 0;
  if (citouAlgo && !listouAlgo) {
    problemas.push(
      inicioSecao < 0
        ? `A resposta cita fontes mas não termina com a seção "${TITULO_SECAO}" listando quais seguir, em ordem.`
        : `A seção "${TITULO_SECAO}" não lista nenhuma fonte no formato [fonte:<id>], mas o texto cita.`,
    );
  }
  if (todas.length === 0 && todasCandidatas.length === 0 && !conhecimentoLigado && !SEM_FONTE.test(normalizar(texto))) {
    problemas.push(
      `Com o conhecimento do modelo desligado, uma resposta sem nenhuma [fonte:<id>] precisa dizer "${FRASE_SEM_FONTE}".`,
    );
  }

  return { aprovada: problemas.length === 0, citadas, listadas, inexistentes, candidatas: todasCandidatas, problemas };
}

export function extrairIds(texto: string): string[] {
  return extrair(texto, MARCADOR, 'fonte');
}

export function extrairCandidatas(texto: string): string[] {
  return extrair(texto, MARCADOR_CANDIDATA, 'candidata');
}

function extrair(texto: string, marcador: RegExp, prefixo: string): string[] {
  const ids: string[] = [];
  const semPrefixo = new RegExp(`^${prefixo}:\\s*`, 'i');
  for (const m of texto.matchAll(marcador)) {
    // Aceita [fonte:a, fonte:b] além de [fonte:a] [fonte:b]
    for (const parte of (m[1] ?? '').split(/[,;]/)) {
      const id = parte.trim().replace(semPrefixo, '').trim();
      if (id && !ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}
