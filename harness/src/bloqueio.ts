import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizar } from './acervo.ts';

// Os dois arquivos moram na pasta do acervo e são da pessoa: ela edita à mão. O código nunca os cria vazios.
export const ARQUIVO_BLOQUEADOS = 'bloqueados.md';
export const ARQUIVO_PREFERENCIAS = 'preferencias.md';

// Um autor por linha. Linha vazia e linha que começa com # (comentário) são ignoradas.
export function lerBloqueados(pasta: string): string[] {
  const caminho = join(pasta, ARQUIVO_BLOQUEADOS);
  if (!existsSync(caminho)) return [];
  return readFileSync(caminho, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

// Devolve a linha do arquivo que bateu, ou null. Bate sem diferenciar maiúsculas nem acentos, e por
// palavras inteiras: "Yuhang Li" bloqueia "Yuhang Li, Xin Dong", mas "Li" não bloqueia "Lin".
export function autorBloqueado(autores: string[], bloqueados: string[]): string | null {
  for (const autor of autores) {
    const a = ` ${palavras(autor)} `;
    for (const b of bloqueados) {
      const p = palavras(b);
      if (p && a.includes(` ${p} `)) return b;
    }
  }
  return null;
}

function palavras(s: string): string {
  return normalizar(s)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Acrescenta o autor ao arquivo. Devolve false quando ele já estava lá.
export function bloquearAutor(pasta: string, autor: string): boolean {
  const nome = autor.trim();
  if (!nome) throw new Error('bloquearAutor: nome vazio');
  if (autorBloqueado([nome], lerBloqueados(pasta))) return false;
  mkdirSync(pasta, { recursive: true });
  const caminho = join(pasta, ARQUIVO_BLOQUEADOS);
  const precisaQuebra = existsSync(caminho) && !readFileSync(caminho, 'utf8').endsWith('\n') && readFileSync(caminho, 'utf8') !== '';
  appendFileSync(caminho, (precisaQuebra ? '\n' : '') + nome + '\n');
  return true;
}

// Texto livre da pessoa ("como eu aprendo"). Sem arquivo, ou arquivo vazio, não há preferência.
export function lerPreferencias(pasta: string): string | null {
  const caminho = join(pasta, ARQUIVO_PREFERENCIAS);
  if (!existsSync(caminho)) return null;
  const t = readFileSync(caminho, 'utf8').trim();
  return t || null;
}
