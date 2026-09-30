import type { Buscador } from './fontes.ts';

// Busca na web pelo servidor MCP público da Exa. Funciona sem chave (testado em 30/09/2026).
// O texto da consulta vai a um terceiro: quem chama é que mostra isso à pessoa, antes de sair.
export const URL_EXA = 'https://mcp.exa.ai/mcp';
const TEMPO_MAX_MS = 30_000;

export interface CandidatoWeb {
  titulo: string;
  link: string;
  // A Exa manda "N/A" quando não sabe; aqui vira null
  publicadoEm: string | null;
  // null = autor desconhecido
  autor: string | null;
  trechos: string;
}

export async function buscarWeb(consulta: string, max: number, buscar: Buscador = fetch): Promise<CandidatoWeb[]> {
  const termos = consulta.trim();
  if (!termos) throw new Error('buscar_web: consulta vazia');
  const corpo = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'web_search_exa', arguments: { query: termos, numResults: max } },
  };
  const resp = await buscar(URL_EXA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(TEMPO_MAX_MS),
  });
  if (!resp.ok) throw new Error(`Exa respondeu ${resp.status}`);
  return lerRespostaExa(await resp.text());
}

// A resposta vem em SSE (linhas "event: message" e "data: {json-rpc}"); aceita também JSON puro.
export function lerRespostaExa(bruto: string): CandidatoWeb[] {
  const mensagens: unknown[] = [];
  const linhasData = bruto.split(/\r?\n/).filter((l) => l.startsWith('data:'));
  if (linhasData.length > 0) {
    for (const l of linhasData) mensagens.push(tentarJson(l.slice(5).trim(), 'Exa: linha data: com JSON inválido'));
  } else {
    mensagens.push(tentarJson(bruto.trim(), 'Exa: resposta nem é SSE nem JSON'));
  }

  const textos: string[] = [];
  for (const m of mensagens) {
    const msg = m as { error?: { message?: string }; result?: { isError?: boolean; content?: { type?: string; text?: string }[] } };
    if (msg.error) throw new Error(`Exa recusou a consulta: ${msg.error.message ?? JSON.stringify(msg.error)}`);
    const texto = (msg.result?.content ?? [])
      .filter((c) => c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text as string)
      .join('\n');
    if (msg.result?.isError) throw new Error(`Exa devolveu erro: ${texto.slice(0, 200)}`);
    if (texto) textos.push(texto);
  }
  if (textos.length === 0) throw new Error('Exa: resposta sem texto de resultado');
  return textos.flatMap(separarResultados);
}

function separarResultados(texto: string): CandidatoWeb[] {
  // O separador só vale quando o próximo bloco começa com "Title:"; "---" dentro de um trecho não corta
  const blocos = texto.split(/\n\s*---\s*\n(?=\s*Title:)/).filter((b) => /^\s*Title:/m.test(b));
  const saida: CandidatoWeb[] = [];
  for (const bloco of blocos) {
    const titulo = campo(bloco, 'Title');
    const link = campo(bloco, 'URL');
    // Sem título ou sem endereço não dá pra propor nem citar
    if (!titulo || !link || !/^https?:\/\//.test(link)) continue;
    const trechos = bloco.match(/^Highlights:\s*\n?([\s\S]*)$/m)?.[1]?.trim() ?? '';
    saida.push({ titulo, link, publicadoEm: desconhecido(campo(bloco, 'Published')), autor: desconhecido(campo(bloco, 'Author')), trechos });
  }
  return saida;
}

function campo(bloco: string, nome: string): string {
  return bloco.match(new RegExp(`^${nome}:[ \\t]*(.*)$`, 'm'))?.[1]?.trim() ?? '';
}

function desconhecido(v: string): string | null {
  return !v || /^(n\/a|na|none|null|unknown)$/i.test(v) ? null : v;
}

function tentarJson(t: string, erro: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    throw new Error(`${erro}: ${t.slice(0, 120)}`);
  }
}
