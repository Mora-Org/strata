import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Resposta real da Exa gravada em 30/09/2026 ("JavaScript closures tutorial for beginners"); nenhum teste sai pra rede
export const SSE_EXA = readFileSync(join(import.meta.dir, 'fixtures', 'exa-closures.sse'), 'utf8');

// Resposta sintética pequena, com autor conhecido, pros testes que precisam de autor
export function sseComAutores(blocos: { titulo: string; url: string; autor: string }[]): string {
  const texto = blocos
    .map((b) => `Title: ${b.titulo}\nURL: ${b.url}\nPublished: 2024-05-01T00:00:00.000Z\nAuthor: ${b.autor}\nHighlights:\nTrecho de ${b.titulo}.`)
    .join('\n\n---\n\n');
  return `event: message\ndata: ${JSON.stringify({ result: { content: [{ type: 'text', text: texto }] }, jsonrpc: '2.0', id: 1 })}\n\n`;
}
