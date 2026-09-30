import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createModels, type Api, type Message, type Model, type Models, type Tool, type ToolCall, type ToolReference } from '@earendil-works/pi-ai';
import { opencodeGoProvider } from '@earendil-works/pi-ai/providers/opencode-go';
import { existeFonte, guardarFonte, lerIndiceRaiz, lerNotaFonte } from './acervo.ts';
import { ARQUIVO_BLOQUEADOS, autorBloqueado, bloquearAutor, lerBloqueados, lerPreferencias } from './bloqueio.ts';
import { iniciarHistorico, rodarCiclo, somarEm, usoVazio, type Ferramenta, type ResultadoCiclo, type Uso } from './ciclo.ts';
import { conferirResposta, extrairIds, type Conferencia } from './citacoes.ts';
import { carregarConfig, gravarBuscaWebSempre, type StrataConfig } from './config.ts';
import { criarFerramentas, criarFerramentaWeb } from './ferramentas.ts';
import type { Buscador } from './fontes.ts';
import { acharPendente, descreverPendente, novoEstado, tirarPendente, type EstadoEstudo, type Pendente } from './pendentes.ts';

export interface Prompts {
  estudo: string;
  conhecimento: string;
  // Anexado ao prompt só com o modo iniciante ligado
  iniciante: string;
  pasta: string;
}

export interface Sessao {
  pastaAcervo: string;
  models: Models;
  modelo: Model<Api>;
  sessionId: string;
  historico: Message[];
  ferramentas: Ferramenta[];
  conhecimentoLigado: boolean;
  prompts: Prompts;
  tetoPassos: number;
  temChave: boolean;
  usoTotal: Uso;
  escrever: (t: string) => void;
  cores: boolean;
  // Fatia 2: candidatos pendentes, modo iniciante e busca na web
  estudo: EstadoEstudo;
  iniciante: boolean;
  buscaLigada: boolean;
  buscaExplicada: boolean;
  ferramentaWeb: Ferramenta;
  // O que o histórico já sabe (última mensagem de sistema aplicada), pra só registrar diferença
  aplicado: { iniciante: boolean; busca: boolean; preferencias: string | null };
}

export interface OpcoesSessao {
  pastaAcervo: string;
  models: Models;
  modelo: Model<Api>;
  // fetch injetável: os testes passam um falso e nada sai pra rede
  buscar?: Buscador;
  conhecimentoLigado: boolean;
  prompts: Prompts;
  temChave: boolean;
  escrever: (t: string) => void;
  cores: boolean;
  tetoPassos?: number;
}

export interface RespostaFinal {
  ciclo: ResultadoCiclo;
  conferencia: Conferencia | null;
  corrigida: boolean;
}

// Teto por rodada do ciclo. A correção pedida pelo conferidor ganha outra rodada com o mesmo teto.
export const TETO_PASSOS = 12;
const SECAO_CONHECIMENTO = 'conhecimento';
const SECAO_INICIANTE = 'iniciante';
const SECAO_PREFERENCIAS = 'preferencias';
const PROVEDORES_INCLUIDOS = ['opencode-go'];

export const AVISO_EXA =
  'Aviso sobre a busca na web: o texto de cada consulta sai da sua máquina e vai pra Exa (exa.ai), um serviço de terceiros.\n' +
  'Só a consulta sai (nunca o seu acervo nem as suas conversas), e cada uma aparece aqui antes de sair. Pra desligar: /busca desligar.\n';

export function novaSessao(o: OpcoesSessao): Sessao {
  const buscar = o.buscar ?? fetch;
  const preferencias = lerPreferencias(o.pastaAcervo);
  const secoes: Record<string, string> = {};
  if (o.conhecimentoLigado) secoes[SECAO_CONHECIMENTO] = o.prompts.conhecimento;
  if (preferencias) secoes[SECAO_PREFERENCIAS] = textoPreferencias(preferencias);

  const s = {
    pastaAcervo: o.pastaAcervo,
    models: o.models,
    modelo: o.modelo,
    sessionId: crypto.randomUUID(),
    historico: [] as Message[],
    ferramentas: [] as Ferramenta[],
    conhecimentoLigado: o.conhecimentoLigado,
    prompts: o.prompts,
    tetoPassos: o.tetoPassos ?? TETO_PASSOS,
    temChave: o.temChave,
    usoTotal: usoVazio(),
    escrever: o.escrever,
    cores: o.cores,
    estudo: novoEstado(),
    iniciante: false,
    buscaLigada: false,
    buscaExplicada: false,
    aplicado: { iniciante: false, busca: false, preferencias },
  } as Sessao;
  const ctx = { estado: s.estudo, escrever: o.escrever, mudarIniciante: (ligado: boolean) => mudarIniciante(s, ligado) };
  s.ferramentas = criarFerramentas(o.pastaAcervo, buscar, ctx);
  s.ferramentaWeb = criarFerramentaWeb(o.pastaAcervo, buscar, ctx);
  s.historico = iniciarHistorico(o.prompts.estudo, secoes, s.ferramentas);
  return s;
}

function textoPreferencias(texto: string): string {
  return `## Preferências da pessoa (preferencias.md)\n\n${texto}`;
}

// Devolve false quando é hora de sair
export async function tratarLinha(s: Sessao, bruta: string): Promise<boolean> {
  const linha = bruta.trim();
  if (!linha) return true;
  // "iniciante desligar" vale com ou sem a barra
  if (/^\/?iniciante\s+desligar$/i.test(linha)) {
    mudarIniciante(s, false);
    sincronizarSistema(s);
    return true;
  }
  if (!linha.startsWith('/')) {
    await perguntar(s, linha);
    return true;
  }
  const [comando, ...resto] = linha.split(/\s+/);
  const arg = resto.join(' ').toLowerCase();
  const argBruto = linha.slice((comando ?? '').length).trim();
  if (comando === '/sair') return false;
  if (comando === '/acervo') {
    const indice = lerIndiceRaiz(s.pastaAcervo);
    s.escrever((indice ?? `(acervo vazio em ${s.pastaAcervo})`).trimEnd() + '\n');
  } else if (comando === '/conhecimento' && (arg === 'ligado' || arg === 'desligado')) {
    mudarConhecimento(s, arg === 'ligado');
  } else if (comando === '/busca') {
    comandoBusca(s, arg);
  } else if (comando === '/iniciante' && (arg === '' || arg === 'ligar')) {
    mudarIniciante(s, true);
    sincronizarSistema(s);
  } else if (comando === '/pendentes') {
    escreverPendentes(s);
  } else if (comando === '/guardar') {
    await comandoGuardar(s, argBruto);
  } else if (comando === '/descartar') {
    comandoDescartar(s, argBruto);
  } else {
    s.escrever(
      'Comandos: /busca ligar, /busca ligar sempre, /busca desligar, /guardar N..., /descartar N..., /pendentes, ' +
        '/iniciante, iniciante desligar, /conhecimento ligado, /conhecimento desligado, /acervo, /sair\n',
    );
  }
  return true;
}

export function mudarConhecimento(s: Sessao, ligado: boolean): void {
  if (s.conhecimentoLigado === ligado) {
    s.escrever(`Conhecimento do modelo já está ${ligado ? 'ligado' : 'desligado'}.\n`);
    return;
  }
  s.conhecimentoLigado = ligado;
  // Mensagem de sistema nova no histórico: o pi-ai reaplica as seções em ordem, e o passado fica como foi
  s.historico.push({
    role: 'system',
    content: '',
    sections: { [SECAO_CONHECIMENTO]: ligado ? s.prompts.conhecimento : null },
    timestamp: Date.now(),
  });
  s.escrever(`Conhecimento do modelo ${ligado ? 'ligado' : 'desligado'}.\n`);
}

// ---------- modo iniciante ----------

// Muda o estado e avisa na tela. Não mexe no histórico: quem chama sincroniza (comando: na hora;
// ferramenta: antes do próximo passo, pra mensagem de sistema não cair entre a chamada e o resultado).
export function mudarIniciante(s: Sessao, ligado: boolean): string {
  if (s.iniciante === ligado) {
    const t = `Modo iniciante já está ${ligado ? 'ligado' : 'desligado'}.`;
    s.escrever(t + '\n');
    return t;
  }
  s.iniciante = ligado;
  if (ligado) {
    s.escrever(
      cor(
        s,
        35,
        '\n>>> modo iniciante: ligado <<<\n' +
          'O Strata responde já e pede a aprovação das fontes depois. Pra voltar ao fluxo normal, escreva: iniciante desligar\n',
      ),
    );
    return 'Modo iniciante LIGADO. Em toda resposta, abra com a linha "Modo iniciante: ligado." e siga as instruções do modo.';
  }
  s.escrever(cor(s, 35, '\n>>> modo iniciante: desligado <<<\nVolta ao fluxo normal: candidatos primeiro, resposta só depois da sua aprovação.\n'));
  return 'Modo iniciante DESLIGADO. Volte ao fluxo normal: proponha candidatos e pare, sem responder o conceito até a aprovação.';
}

// ---------- busca na web ----------

function comandoBusca(s: Sessao, arg: string): void {
  if (arg === 'ligar' || arg === 'ligar sempre') {
    ligarBusca(s);
    if (arg === 'ligar sempre') {
      try {
        const onde = gravarBuscaWebSempre();
        s.escrever(`Gravei busca_web: true em ${onde}. Nas próximas sessões a busca já começa ligada.\n`);
      } catch (e) {
        s.escrever(cor(s, 31, `erro: não consegui gravar no config: ${e instanceof Error ? e.message : String(e)}\nA busca segue ligada só nesta sessão.\n`));
      }
    }
  } else if (arg === 'desligar') {
    desligarBusca(s);
  } else {
    s.escrever(`Busca na web: ${s.buscaLigada ? 'ligada' : 'desligada'}. Uso: /busca ligar, /busca ligar sempre, /busca desligar\n`);
  }
}

export function ligarBusca(s: Sessao): void {
  if (s.buscaLigada) {
    s.escrever('A busca na web já está ligada.\n');
    return;
  }
  s.buscaLigada = true;
  s.ferramentas.push(s.ferramentaWeb);
  if (!s.buscaExplicada) {
    s.buscaExplicada = true;
    s.escrever(cor(s, 33, AVISO_EXA));
  }
  s.escrever('Busca na web: ligada nesta sessão.\n');
  sincronizarSistema(s);
}

export function desligarBusca(s: Sessao): void {
  if (!s.buscaLigada) {
    s.escrever('A busca na web já está desligada.\n');
    return;
  }
  s.buscaLigada = false;
  s.ferramentas = s.ferramentas.filter((f) => f !== s.ferramentaWeb);
  s.escrever('Busca na web: desligada nesta sessão. Se o config tiver busca_web: true, ela volta ligada na próxima sessão.\n');
  sincronizarSistema(s);
}

// Registra no histórico o que mudou desde a última vez: seções do prompt (iniciante, preferências) e as ferramentas (buscar_web)
export function sincronizarSistema(s: Sessao): void {
  const secoes: Record<string, string | null> = {};
  let toolsAdded: Tool[] | undefined;
  let toolsRemoved: ToolReference[] | undefined;

  if (s.iniciante !== s.aplicado.iniciante) secoes[SECAO_INICIANTE] = s.iniciante ? s.prompts.iniciante : null;
  // A pessoa pode editar preferencias.md entre uma pergunta e outra: lê de novo a cada vez
  const prefs = lerPreferencias(s.pastaAcervo);
  if (prefs !== s.aplicado.preferencias) secoes[SECAO_PREFERENCIAS] = prefs ? textoPreferencias(prefs) : null;
  if (s.buscaLigada !== s.aplicado.busca) {
    if (s.buscaLigada) toolsAdded = [s.ferramentaWeb.definicao];
    else toolsRemoved = [{ name: s.ferramentaWeb.definicao.name }];
  }

  if (Object.keys(secoes).length === 0 && !toolsAdded && !toolsRemoved) return;
  s.historico.push({
    role: 'system',
    content: '',
    ...(Object.keys(secoes).length > 0 ? { sections: secoes } : {}),
    ...(toolsAdded ? { toolsAdded } : {}),
    ...(toolsRemoved ? { toolsRemoved } : {}),
    timestamp: Date.now(),
  });
  s.aplicado = { iniciante: s.iniciante, busca: s.buscaLigada, preferencias: prefs };
}

// ---------- aprovação: /guardar e /descartar ----------

function escreverPendentes(s: Sessao): void {
  if (s.estudo.pendentes.length === 0) {
    s.escrever('Nenhum candidato pendente.\n');
    return;
  }
  const linhas = s.estudo.pendentes.map((p) => {
    const aviso = p.autorDesconhecido
      ? `\n    ATENÇÃO: não sei quem escreveu. Valide com /guardar ${p.n} --autor "Nome" ou /guardar ${p.n} --sem-autor`
      : '';
    return descreverPendente(p) + aviso;
  });
  s.escrever(
    `\nCandidatos aguardando a sua decisão (nada disto está no acervo):\n${linhas.join('\n')}\n` +
      'Aprove com /guardar N (vários: /guardar 1 3). Descarte com /descartar N (o autor vai pra acervo/bloqueados.md).\n',
  );
}

function tokenizar(t: string): string[] {
  return [...t.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? '');
}

interface Aprovada {
  id: string;
  titulo: string;
  tema: string;
}

async function comandoGuardar(s: Sessao, args: string): Promise<void> {
  const toks = tokenizar(args);
  const numeros: number[] = [];
  let autor: string | undefined;
  let semAutor = false;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i] ?? '';
    if (t === '--autor') {
      autor = toks[++i]?.trim();
      if (!autor) return void s.escrever('erro: --autor precisa do nome, por exemplo /guardar 2 --autor "Maria Silva"\n');
    } else if (t === '--sem-autor') {
      semAutor = true;
    } else if (/^\d+$/.test(t)) {
      if (!numeros.includes(Number(t))) numeros.push(Number(t));
    } else {
      return void s.escrever(`erro: não entendi "${t}". Uso: /guardar 1 3, /guardar 2 --autor "Nome" ou /guardar 2 --sem-autor\n`);
    }
  }
  if (autor && semAutor) return void s.escrever('erro: use --autor "Nome" ou --sem-autor, não os dois.\n');
  if (numeros.length === 0) {
    s.escrever('Uso: /guardar 1 3 (números da lista de candidatos). /pendentes mostra a lista.\n');
    return;
  }

  const aprovadas: Aprovada[] = [];
  const bloqueados = lerBloqueados(s.pastaAcervo);
  for (const n of numeros) {
    const p = acharPendente(s.estudo, n);
    if (!p) {
      s.escrever(cor(s, 31, `Candidato ${n}: não existe na lista pendente (vale o número mostrado na lista).\n`));
      continue;
    }
    let autores = p.pedido.autores;
    if (p.autorDesconhecido) {
      if (autor) autores = [autor];
      else if (!semAutor) {
        s.escrever(
          cor(
            s,
            33,
            `Candidato ${n} ("${p.pedido.titulo}"): não sei quem escreveu, então não salvei.\n` +
              `  Valide com /guardar ${n} --autor "Nome" (o nome vai pra nota) ou /guardar ${n} --sem-autor (salva sem autor).\n`,
          ),
        );
        continue;
      }
    }
    const barrado = autorBloqueado(autores, bloqueados);
    if (barrado) {
      s.escrever(cor(s, 31, `Candidato ${n}: o autor "${barrado}" está em ${ARQUIVO_BLOQUEADOS}, então não salvei. Tire a linha de lá se mudou de ideia.\n`));
      continue;
    }
    try {
      const r = guardarFonte(s.pastaAcervo, { ...p.pedido, autores });
      tirarPendente(s.estudo, n);
      aprovadas.push({ id: r.id, titulo: p.pedido.titulo, tema: r.tema });
      s.escrever(`Guardada: [fonte:${r.id}] ${p.pedido.titulo} (tema ${r.tema}, posição ${r.posicao})\n`);
    } catch (e) {
      s.escrever(cor(s, 31, `Candidato ${n}: não consegui guardar: ${e instanceof Error ? e.message : String(e)}\n`));
    }
  }
  if (aprovadas.length === 0) return;

  s.escrever('Iniciando um turno novo pra o modelo responder com o que você aprovou.\n');
  const lista = aprovadas.map((a) => `- [fonte:${a.id}] ${a.titulo}`).join('\n');
  await perguntar(
    s,
    '[Strata] A pessoa aprovou estas fontes, que agora estão no acervo:\n' +
      lista +
      '\nResponda agora à pergunta original citando SÓ fontes aprovadas, como [fonte:<id>], e termine com a seção "## Fontes pra seguir". ' +
      'Não cite candidato que a pessoa não aprovou. Se você já tinha respondido no modo iniciante, não repita a resposta: ' +
      'diga só que estas fontes agora valem como [fonte:<id>] e o que cada uma acrescenta.',
  );
}

function comandoDescartar(s: Sessao, args: string): void {
  const toks = tokenizar(args);
  const numeros = toks.filter((t) => /^\d+$/.test(t)).map(Number);
  if (numeros.length === 0 || numeros.length !== toks.length) {
    s.escrever('Uso: /descartar 2 (ou vários: /descartar 2 4). O autor vai pra acervo/bloqueados.md.\n');
    return;
  }
  for (const n of new Set(numeros)) {
    const p = acharPendente(s.estudo, n);
    if (!p) {
      s.escrever(cor(s, 31, `Candidato ${n}: não existe na lista pendente.\n`));
      continue;
    }
    tirarPendente(s.estudo, n);
    if (p.autorDesconhecido) {
      s.escrever(`Descartado [${n}] "${p.pedido.titulo}". Autor desconhecido: não dá pra bloquear por autor, só descartei este.\n`);
      continue;
    }
    // O primeiro autor é o principal; bloquear todos de um artigo com dez autores seria exagero
    const principal = p.pedido.autores[0] as string;
    const novo = bloquearAutor(s.pastaAcervo, principal);
    s.escrever(
      novo
        ? `Descartado [${n}] "${p.pedido.titulo}". Autor bloqueado: ${principal} (${ARQUIVO_BLOQUEADOS}, nenhuma busca traz mais material dele).\n`
        : `Descartado [${n}] "${p.pedido.titulo}". ${principal} já estava em ${ARQUIVO_BLOQUEADOS}.\n`,
    );
  }
}

// ---------- pergunta e conferência ----------

export async function perguntar(s: Sessao, pergunta: string): Promise<RespostaFinal | null> {
  if (!s.temChave) {
    s.escrever(`erro: falta a chave do provedor ${s.modelo.provider}. Defina a variável de ambiente e abra de novo.\n`);
    return null;
  }
  sincronizarSistema(s);
  s.estudo.propostosNoTurno = 0;
  s.historico.push({ role: 'user', content: pergunta, timestamp: Date.now() });
  const uso = usoVazio();

  let ciclo = await rodarComTerminal(s, uso);
  if (ciclo.fim !== 'resposta') {
    avisarFimAnormal(s, ciclo);
    fecharResposta(s, uso);
    return { ciclo, conferencia: null, corrigida: false };
  }

  // Fluxo A: o modelo propôs candidatos e parou, sem responder o conceito. Não há o que conferir: a resposta vem depois do /guardar.
  if (!s.iniciante && s.estudo.propostosNoTurno > 0 && extrairIds(ciclo.texto).length === 0) {
    s.escrever(cor(s, 32, '\nAguardando a sua aprovação: o modelo só responde depois do /guardar.\n'));
    escreverPendentes(s);
    fecharResposta(s, uso);
    return { ciclo, conferencia: null, corrigida: false };
  }

  let conferencia = conferir(s, ciclo.texto);
  let corrigida = false;
  if (!conferencia.aprovada) {
    // Uma chance de correção: o modelo vê o motivo e pode propor a fonte que faltou ou tirar a citação.
    // Mais de uma vira laço caro; se falhar de novo, a resposta fica marcada como reprovada.
    s.escrever(cor(s, 33, `\nConferidor: reprovou.\n${listar(conferencia.problemas)}Pedindo ao modelo pra corrigir uma vez.\n`));
    s.historico.push({
      role: 'user',
      content:
        '[Conferidor do Strata] Sua última resposta não passou na conferência de citações:\n' +
        listar(conferencia.problemas) +
        'Corrija e escreva a resposta final inteira de novo. Se faltou uma fonte, proponha com propor_fonte; ela só vira [fonte:<id>] depois que a pessoa aprovar.',
      timestamp: Date.now(),
    });
    ciclo = await rodarComTerminal(s, uso);
    if (ciclo.fim !== 'resposta') {
      avisarFimAnormal(s, ciclo);
      fecharResposta(s, uso);
      return { ciclo, conferencia, corrigida: false };
    }
    conferencia = conferir(s, ciclo.texto);
    corrigida = true;
  }

  if (conferencia.aprovada) {
    const extra = corrigida ? ' na segunda tentativa' : '';
    const cand = conferencia.candidatas.length > 0 ? `, ${conferencia.candidatas.length} candidata(s) ainda não aprovada(s)` : '';
    s.escrever(cor(s, 32, `\nConferidor: ok${extra} (${conferencia.citadas.length} citada(s) no texto, ${conferencia.listadas.length} pra seguir${cand}).\n`));
  } else {
    s.escrever(cor(s, 31, `\nConferidor: reprovou de novo. A resposta acima NÃO passou na conferência:\n${listar(conferencia.problemas)}`));
  }
  escreverLinks(s, conferencia);
  if (s.estudo.propostosNoTurno > 0) escreverPendentes(s);
  fecharResposta(s, uso);
  return { ciclo, conferencia, corrigida };
}

function conferir(s: Sessao, texto: string): Conferencia {
  return conferirResposta(texto, (id) => existeFonte(s.pastaAcervo, id), s.conhecimentoLigado, {
    iniciante: s.iniciante,
    pendente: (id) => s.estudo.pendentes.some((p) => p.id === id),
  });
}

async function rodarComTerminal(s: Sessao, uso: Uso): Promise<ResultadoCiclo> {
  let colunaZero = true;
  // O modelo às vezes manda só quebras de linha antes de chamar ferramenta; pular isso no começo de cada passo
  let comecoDoPasso = true;
  const escrever = (t: string) => {
    if (!t) return;
    s.escrever(t);
    colunaZero = t.endsWith('\n');
  };
  const novaLinha = () => {
    if (!colunaZero) escrever('\n');
  };
  s.escrever('\n');
  const r = await rodarCiclo(s.historico, {
    models: s.models,
    modelo: s.modelo,
    sessionId: s.sessionId,
    ferramentas: s.ferramentas,
    tetoPassos: s.tetoPassos,
    antesDoPasso: () => sincronizarSistema(s),
    observador: {
      aoTexto: (d) => {
        if (comecoDoPasso && !d.trim()) return;
        escrever(comecoDoPasso ? d.trimStart() : d);
        comecoDoPasso = false;
      },
      aoChamar: (c) => {
        novaLinha();
        escrever(cor(s, 36, `  → ${resumirChamada(c)}\n`));
      },
      aoResultado: (_c, r) => {
        escrever(cor(s, r.erro ? 31 : 90, `    ← ${r.erro ? 'erro: ' : ''}${encurtar(primeiraLinhaUtil(r.texto), 140)}\n`));
        comecoDoPasso = true;
      },
    },
  });
  novaLinha();
  somarEm(uso, r.uso);
  return r;
}

function avisarFimAnormal(s: Sessao, r: ResultadoCiclo): void {
  if (r.fim === 'teto') s.escrever(cor(s, 31, `\nParou no teto de ${s.tetoPassos} passos sem resposta final.\n`));
  else s.escrever(cor(s, 31, `\nerro do provedor: ${r.erro}\n`));
}

// Os links saem do acervo (e da lista pendente), não do texto do modelo: é o jeito de o link estar certo sempre
function escreverLinks(s: Sessao, c: Conferencia): void {
  const ids = [...new Set([...c.listadas, ...c.citadas])].filter((id) => existeFonte(s.pastaAcervo, id));
  if (ids.length > 0) {
    const linhas = ids.map((id) => {
      const n = lerNotaFonte(s.pastaAcervo, id);
      return n ? `  [fonte:${id}] ${n.titulo}${n.ano ? ` (${n.ano})` : ''} ${n.link}` : `  [fonte:${id}]`;
    });
    s.escrever(`Links das fontes citadas, lidos do acervo:\n${linhas.join('\n')}\n`);
  }
  const pendentes = c.candidatas.map((id) => s.estudo.pendentes.find((p: Pendente) => p.id === id)).filter((p): p is Pendente => p !== undefined);
  if (pendentes.length > 0) {
    const linhas = pendentes.map((p) => `  [candidata:${p.id}] (número ${p.n}) ${p.pedido.titulo} ${p.pedido.link}`);
    s.escrever(`Candidatas citadas, AINDA NÃO APROVADAS (só estão na lista pendente):\n${linhas.join('\n')}\n`);
  }
}

function fecharResposta(s: Sessao, uso: Uso): void {
  somarEm(s.usoTotal, uso);
  s.escrever(cor(s, 90, `[${descreverUso(uso)} | sessão: ${dinheiro(s.usoTotal.custo)}]\n`));
}

export function descreverUso(u: Uso): string {
  const n = (x: number) => x.toLocaleString('pt-BR');
  return (
    `${u.chamadas} chamada(s) ao modelo | tokens: ${n(u.entrada)} de entrada + ${n(u.cache)} do cache, ` +
    `${n(u.saida)} de saída | custo: ${dinheiro(u.custo)}`
  );
}

function dinheiro(v: number): string {
  return 'US$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 5, maximumFractionDigits: 5 });
}

function resumirChamada(c: ToolCall): string {
  const partes = Object.entries(c.arguments).map(([k, v]) => {
    const t = typeof v === 'string' ? JSON.stringify(encurtar(v, 50)) : encurtar(JSON.stringify(v), 50);
    return `${k}=${t}`;
  });
  return `${c.name}(${partes.join(', ')})`;
}

// Pula o frontmatter das notas e títulos vazios pra linha do terminal dizer algo
function primeiraLinhaUtil(texto: string): string {
  const semFrontmatter = texto.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  return (semFrontmatter.split('\n').find((l) => l.trim() && !/^#+\s*$/.test(l.trim())) ?? '').trim();
}

function listar(itens: string[]): string {
  return itens.map((p) => `  - ${p}\n`).join('');
}

function encurtar(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}

function cor(s: Sessao, codigo: number, t: string): string {
  return s.cores ? `\x1b[${codigo}m${t}\x1b[0m` : t;
}

// ---------- arranque ----------

// Os prompts ficam em arquivo ao lado do executável (ou do código), pra quem usa editar sem recompilar
export function carregarPrompts(): Prompts {
  const candidatas = [
    join(dirname(process.execPath), 'modos'),
    join(dirname(process.execPath), '..', 'modos'),
    join(import.meta.dir, '..', 'modos'),
  ];
  const pasta = candidatas.find((p) => existsSync(join(p, 'estudo.md')));
  if (!pasta) throw new Error(`não achei a pasta modos/ com estudo.md. Procurei em:\n  ${candidatas.join('\n  ')}`);
  const ler = (nome: string): string => {
    const caminho = join(pasta, nome);
    if (!existsSync(caminho)) throw new Error(`falta ${caminho}`);
    return readFileSync(caminho, 'utf8');
  };
  return { estudo: ler('estudo.md'), conhecimento: ler('conhecimento-do-modelo.md'), iniciante: ler('iniciante.md'), pasta };
}

function montarModelos(config: StrataConfig): { models: Models; modelo: Model<Api> } {
  // Só o OpenCode Go entra no executável: puxar todos os provedores do pi-ai incharia o binário
  if (!PROVEDORES_INCLUIDOS.includes(config.provedor)) {
    throw new Error(`provedor "${config.provedor}" não está incluído nesta versão. Incluídos: ${PROVEDORES_INCLUIDOS.join(', ')}.`);
  }
  const models = createModels();
  models.setProvider(opencodeGoProvider());
  const modelo = models.getModel(config.provedor, config.modelo);
  if (!modelo) {
    const ids = models.getModels(config.provedor).map((m) => m.id).join(', ');
    throw new Error(`modelo "${config.modelo}" não existe no provedor ${config.provedor}. Existem: ${ids}`);
  }
  return { models, modelo };
}

function promptDoTerminal(s: Sessao): string {
  return `${s.iniciante ? '[iniciante] ' : ''}você> `;
}

async function main(): Promise<void> {
  const config = carregarConfig();
  const prompts = carregarPrompts();
  const { models, modelo } = montarModelos(config);
  const temChave = (await models.checkAuth(config.provedor)) !== undefined;
  const interativo = Boolean(process.stdin.isTTY);
  const escrever = (t: string) => void process.stdout.write(t);

  const s = novaSessao({
    pastaAcervo: config.pastaAcervo,
    models,
    modelo,
    conhecimentoLigado: config.conhecimentoLigado,
    prompts,
    temChave,
    escrever,
    cores: Boolean(process.stdout.isTTY),
  });

  escrever(
    [
      'Strata, modo de estudo',
      `modelo: ${modelo.provider}/${modelo.id}`,
      `acervo: ${config.pastaAcervo}`,
      `conhecimento do modelo: ${config.conhecimentoLigado ? 'ligado' : 'desligado'}`,
      `busca na web: ${config.buscaWeb ? 'ligada (config)' : 'desligada'}`,
      `config: ${config.origem}`,
      `modos: ${prompts.pasta}`,
      'comandos: /busca, /guardar, /descartar, /pendentes, /iniciante, /conhecimento, /acervo, /sair',
      '',
    ].join('\n'),
  );
  if (!temChave) escrever(`aviso: falta a chave do provedor ${config.provedor} (OPENCODE_API_KEY). /acervo funciona; perguntas não.\n`);
  if (config.buscaWeb) ligarBusca(s);

  if (interativo) escrever(`\n${promptDoTerminal(s)}`);
  for await (const linha of console) {
    // Com entrada por pipe a pergunta não aparece na tela; repetir deixa a transcrição legível
    if (!interativo && linha.trim()) escrever(`\n${s.iniciante ? '[iniciante] ' : ''}> ${linha.trim()}\n`);
    if (!(await tratarLinha(s, linha))) break;
    if (interativo) escrever(`\n${promptDoTerminal(s)}`);
  }
  escrever(`\nFim da sessão. Total: ${descreverUso(s.usoTotal)}\n`);
  process.exit(0);
}

if (import.meta.main) {
  main().catch((e: unknown) => {
    process.stderr.write(`erro: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  });
}
