import { beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { autorBloqueado, bloquearAutor, lerBloqueados, lerPreferencias } from '../src/bloqueio.ts';
import { criarFerramentas } from '../src/ferramentas.ts';
import { zerarEsperaArxiv, type Buscador } from '../src/fontes.ts';

const XML_ARXIV = readFileSync(join(import.meta.dir, 'fixtures', 'arxiv-quantizacao.xml'), 'utf8');
const JSON_CROSSREF = readFileSync(join(import.meta.dir, 'fixtures', 'crossref-quantizacao.json'), 'utf8');

const buscadorFalso: Buscador = async (url) => {
  if (url.startsWith('https://export.arxiv.org/')) return new Response(XML_ARXIV, { headers: { 'content-type': 'application/atom+xml' } });
  if (url.startsWith('https://api.crossref.org/')) return new Response(JSON_CROSSREF, { headers: { 'content-type': 'application/json' } });
  throw new Error(`teste tentou sair pra rede: ${url}`);
};

function pastaNova(): string {
  return mkdtempSync(join(tmpdir(), 'strata-bloq-'));
}

describe('bloqueados.md', () => {
  test('um autor por linha; vazias e comentários com # são ignorados', () => {
    const pasta = pastaNova();
    expect(lerBloqueados(pasta)).toEqual([]);
    writeFileSync(join(pasta, 'bloqueados.md'), '# quem eu não quero ver\n\nJane Doe\n   \n  Fulano de Tal  \n#Ignorado\r\nBeltrano\r\n');
    expect(lerBloqueados(pasta)).toEqual(['Jane Doe', 'Fulano de Tal', 'Beltrano']);
  });

  test('bate sem diferenciar maiúsculas nem acentos, por palavras inteiras', () => {
    const b = ['João Pereira', 'Li'];
    expect(autorBloqueado(['joao PEREIRA'], b)).toBe('João Pereira');
    expect(autorBloqueado(['Maria', 'Joao Pereira'], b)).toBe('João Pereira');
    expect(autorBloqueado(['Joao Pereira, Maria Souza'], b)).toBe('João Pereira');
    expect(autorBloqueado(['Yuhang Li'], b)).toBe('Li');
    // "Li" não bloqueia "Lin" nem "Olivia"
    expect(autorBloqueado(['Wei Lin', 'Olivia Nunes'], b)).toBeNull();
    expect(autorBloqueado([], b)).toBeNull();
    expect(autorBloqueado(['Qualquer'], [])).toBeNull();
  });

  test('bloquearAutor cria o arquivo, acrescenta e não duplica', () => {
    const pasta = pastaNova();
    expect(bloquearAutor(pasta, 'Jane Doe')).toBe(true);
    expect(bloquearAutor(pasta, 'jane doe')).toBe(false);
    expect(bloquearAutor(pasta, 'Outro Autor')).toBe(true);
    expect(readFileSync(join(pasta, 'bloqueados.md'), 'utf8')).toBe('Jane Doe\nOutro Autor\n');
  });

  test('bloquearAutor respeita arquivo editado à mão sem quebra de linha no fim', () => {
    const pasta = pastaNova();
    writeFileSync(join(pasta, 'bloqueados.md'), '# meus\nJane Doe');
    bloquearAutor(pasta, 'Outro');
    expect(lerBloqueados(pasta)).toEqual(['Jane Doe', 'Outro']);
  });
});

describe('preferencias.md', () => {
  test('lê o texto livre; sem arquivo ou vazio, não há preferência', () => {
    const pasta = pastaNova();
    expect(lerPreferencias(pasta)).toBeNull();
    writeFileSync(join(pasta, 'preferencias.md'), '  \n');
    expect(lerPreferencias(pasta)).toBeNull();
    writeFileSync(join(pasta, 'preferencias.md'), 'Aprendo com exemplos.\n');
    expect(lerPreferencias(pasta)).toBe('Aprendo com exemplos.');
  });
});

describe('buscar_artigos com autor bloqueado', () => {
  beforeEach(() => zerarEsperaArxiv());

  test('filtra no arXiv e no Crossref, e o terminal diz quantos', async () => {
    const pasta = pastaNova();
    writeFileSync(join(pasta, 'bloqueados.md'), 'yuhang li\n');
    const escrito: string[] = [];
    const ferramenta = criarFerramentas(pasta, buscadorFalso, {
      estado: { pendentes: [], proximo: 1, propostosNoTurno: 0 },
      escrever: (t) => escrito.push(t),
      mudarIniciante: () => '',
    }).find((f) => f.definicao.name === 'buscar_artigos')!;
    const r = await ferramenta.executar({ termos: 'weight quantization neural', max: 3 });
    // O primeiro do arXiv é de Yuhang Li
    expect(r.texto).toContain('## arXiv: 2 resultado(s) (1 filtrado(s) por autor bloqueado)');
    expect(r.texto).not.toContain('arxiv-1909.13144');
    expect(escrito.join('')).toContain('filtro de autores bloqueados (1 na lista), arXiv: 1 resultado(s) filtrado(s)');
    expect(escrito.join('')).toContain('Crossref: 0 resultado(s) filtrado(s)');
  });

  test('sem ninguém bloqueado, o terminal não fala do filtro', async () => {
    const pasta = pastaNova();
    const escrito: string[] = [];
    const ferramenta = criarFerramentas(pasta, buscadorFalso, {
      estado: { pendentes: [], proximo: 1, propostosNoTurno: 0 },
      escrever: (t) => escrito.push(t),
      mudarIniciante: () => '',
    }).find((f) => f.definicao.name === 'buscar_artigos')!;
    const r = await ferramenta.executar({ termos: 'weight quantization neural', max: 3 });
    expect(r.texto).toContain('## arXiv: 3 resultado(s)');
    expect(escrito.join('')).toBe('');
  });
});
