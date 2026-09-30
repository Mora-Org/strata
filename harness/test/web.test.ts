import { describe, expect, test } from 'bun:test';
import { buscarWeb, lerRespostaExa, URL_EXA } from '../src/web.ts';
import { SSE_EXA, sseComAutores } from './ajuda.ts';

describe('Exa: leitura da resposta', () => {
  test('lê a fixture real: 5 resultados, autor N/A vira desconhecido, data N/A vira nula', () => {
    const r = lerRespostaExa(SSE_EXA);
    expect(r.length).toBe(5);
    const mdn = r[0]!;
    expect(mdn.titulo).toBe('Closures - JavaScript - MDN Web Docs - Mozilla');
    expect(mdn.link).toBe('https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Closures');
    expect(mdn.publicadoEm).toBe('2025-11-04T00:00:00.000Z');
    expect(mdn.autor).toBeNull();
    expect(mdn.trechos).toStartWith('A closure is the combination of a function');
    expect(r.every((c) => c.autor === null)).toBe(true);
    const semData = r.find((c) => c.link === 'https://www.javascripttutorial.net/javascript-closure/')!;
    expect(semData.publicadoEm).toBeNull();
    // Os trechos de um resultado não vazam pro vizinho
    expect(mdn.trechos).not.toContain('Title:');
    expect(r[1]!.titulo).toBe('How Closures Work in JavaScript: A Handbook for Developers');
  });

  test('autor conhecido é lido como texto', () => {
    const r = lerRespostaExa(
      sseComAutores([
        { titulo: 'A', url: 'https://ex.com/a', autor: 'Jane Doe' },
        { titulo: 'B', url: 'https://ex.com/b', autor: 'N/A' },
      ]),
    );
    expect(r.map((c) => c.autor)).toEqual(['Jane Doe', null]);
    expect(r[0]!.publicadoEm).toBe('2024-05-01T00:00:00.000Z');
  });

  test('erro JSON-RPC, resultado marcado como erro e lixo viram erro explícito', () => {
    const rpc = `event: message\ndata: ${JSON.stringify({ error: { code: -32602, message: 'argumentos inválidos' }, jsonrpc: '2.0', id: 1 })}\n\n`;
    expect(() => lerRespostaExa(rpc)).toThrow('argumentos inválidos');
    const marcado = `data: ${JSON.stringify({ result: { isError: true, content: [{ type: 'text', text: 'rate limit' }] } })}\n`;
    expect(() => lerRespostaExa(marcado)).toThrow('rate limit');
    expect(() => lerRespostaExa('isto não é nada')).toThrow('nem é SSE nem JSON');
    expect(() => lerRespostaExa(`data: ${JSON.stringify({ result: { content: [] } })}\n`)).toThrow('sem texto');
  });
});

describe('Exa: a chamada', () => {
  test('POST JSON-RPC pro endereço certo, com os headers e a consulta', async () => {
    let visto: { url: string; init?: RequestInit } | null = null;
    const r = await buscarWeb('JavaScript closures tutorial for beginners', 5, async (url, init) => {
      visto = { url, ...(init ? { init } : {}) };
      return new Response(SSE_EXA, { headers: { 'content-type': 'text/event-stream' } });
    });
    expect(r.length).toBe(5);
    expect(visto!.url).toBe(URL_EXA);
    expect(visto!.init?.method).toBe('POST');
    const headers = visto!.init?.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers.Accept).toBe('application/json, text/event-stream');
    const corpo = JSON.parse(String(visto!.init?.body));
    expect(corpo).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'web_search_exa', arguments: { query: 'JavaScript closures tutorial for beginners', numResults: 5 } },
    });
  });

  test('HTTP com erro e consulta vazia são erros claros, sem fallback', async () => {
    expect(buscarWeb('x', 5, async () => new Response('fora', { status: 503 }))).rejects.toThrow('Exa respondeu 503');
    expect(buscarWeb('   ', 5, async () => new Response(''))).rejects.toThrow('consulta vazia');
  });
});
