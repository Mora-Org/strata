import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  getCurrentSystemPrompt,
  getCurrentTools,
  type Message,
} from '@earendil-works/pi-ai';
import { guardarFonte, lerIndiceRaiz, lerNotaFonte } from '../src/acervo.ts';
import { lerBloqueados } from '../src/bloqueio.ts';
import { proporCandidato } from '../src/pendentes.ts';
import type { Buscador } from '../src/fontes.ts';
import { carregarPrompts, novaSessao, tratarLinha, type Sessao } from '../src/main.ts';
import { URL_EXA } from '../src/web.ts';
import { sseComAutores, SSE_EXA } from './ajuda.ts';

const configOriginal = process.env.STRATA_CONFIG;
afterEach(() => {
  if (configOriginal === undefined) delete process.env.STRATA_CONFIG;
  else process.env.STRATA_CONFIG = configOriginal;
});

function preparar(conhecimentoLigado = false, pastaExistente?: string) {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const pasta = pastaExistente ?? mkdtempSync(join(tmpdir(), 'strata-sessao-'));
  const saida: string[] = [];
  // O que a Exa "responde" neste teste, e as consultas que chegaram nela
  const exa = { resposta: SSE_EXA, consultas: [] as string[] };
  // Sem rede: qualquer saída que não seja a Exa falsa é defeito
  const buscar: Buscador = async (url, init) => {
    if (url === URL_EXA) {
      exa.consultas.push(JSON.parse(String(init?.body)).params.arguments.query);
      return new Response(exa.resposta, { headers: { 'content-type': 'text/event-stream' } });
    }
    throw new Error(`teste tentou sair pra rede: ${url}`);
  };
  const s: Sessao = novaSessao({
    pastaAcervo: pasta,
    models,
    modelo: faux.getModel(),
    buscar,
    conhecimentoLigado,
    prompts: carregarPrompts(),
    temChave: true,
    escrever: (t) => saida.push(t),
    cores: false,
  });
  return { faux, s, pasta, saida: () => saida.join(''), exa };
}

const pedidoBase = {
  tipo: 'pagina' as const,
  titulo: 'Closures explicadas',
  autores: ['Jane Doe'],
  ano: 2024,
  link: 'https://ex.com/a',
  tema: 'Closures em JavaScript',
  descricaoTema: 'Funções que lembram o escopo',
  oQueDiz: 'Uma closure guarda as variáveis do escopo onde nasceu.',
  praQueServe: 'Entender closures do zero.',
};

const argsPropor = (o: Record<string, unknown> = {}) => ({
  titulo: pedidoBase.titulo,
  autores: pedidoBase.autores,
  ano: pedidoBase.ano,
  link: pedidoBase.link,
  tipo: 'pagina',
  tema: pedidoBase.tema,
  descricao_tema: pedidoBase.descricaoTema,
  o_que_diz: pedidoBase.oQueDiz,
  pra_que_serve: pedidoBase.praQueServe,
  ...o,
});

const nomesDeFerramentas = (messages: Message[]) => getCurrentTools(messages).map((t) => t.name);

function ultimoUsuario(messages: Message[]): string {
  const u = [...messages].reverse().find((m) => m.role === 'user');
  return u?.role === 'user' && typeof u.content === 'string' ? u.content : '';
}

describe('sessão no terminal', () => {
  test('conferidor reprova, pede correção uma vez e aprova', async () => {
    const { faux, s, pasta, saida } = preparar();
    guardarFonte(pasta, { ...pedidoBase, tema: 'Ajuste fino eficiente', link: 'https://arxiv.org/abs/2106.09685', arxiv: '2106.09685', tipo: 'artigo' });
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('ler_indice', {})], { stopReason: 'toolUse' }),
      // Cita o que não está no acervo: o conferidor tem que pegar
      fauxAssistantMessage('LoRA congela os pesos [fonte:arxiv-2106.09686].\n\n## Fontes pra seguir\n\n1. [fonte:arxiv-2106.09686] LoRA'),
      fauxAssistantMessage('LoRA congela os pesos [fonte:arxiv-2106.09685].\n\n## Fontes pra seguir\n\n1. [fonte:arxiv-2106.09685] LoRA'),
    ]);
    await tratarLinha(s, 'o que é LoRA?');
    const texto = saida();
    expect(texto).toContain('→ ler_indice()');
    expect(texto).toContain('Conferidor: reprovou.');
    expect(texto).toContain('[fonte:arxiv-2106.09686] não existe no acervo');
    expect(texto).toContain('Conferidor: ok na segunda tentativa (1 citada(s) no texto, 1 pra seguir).');
    expect(texto).toContain('[fonte:arxiv-2106.09685] Closures explicadas (2024) https://arxiv.org/abs/2106.09685');
    expect(texto).toContain('3 chamada(s) ao modelo');
    expect(faux.getPendingResponseCount()).toBe(0);
  });

  test('conhecimento desligado recusa resposta de memória; ligado aceita', async () => {
    const { faux, s, saida } = preparar(false);
    faux.setResponses([fauxAssistantMessage('Não achei fonte sobre o método Zorblax.')]);
    await tratarLinha(s, 'o que é o método Zorblax?');
    expect(saida()).toContain('Conferidor: ok');

    await tratarLinha(s, '/conhecimento ligado');
    const ultima = s.historico.at(-1);
    expect(ultima?.role).toBe('system');
    expect(ultima?.role === 'system' && ultima.sections?.conhecimento).toStartWith('## Conhecimento do modelo: ligado');
    faux.setResponses([
      (contexto) => {
        // O prompt que chega ao modelo tem que carregar o trecho do conhecimento ligado
        const temTrecho = getCurrentSystemPrompt(contexto.messages).includes('Conhecimento do modelo: ligado');
        return fauxAssistantMessage(temTrecho ? 'Zorblax, pelo que sei, não existe.' : 'SEM TRECHO');
      },
    ]);
    await tratarLinha(s, 'o que é o método Zorblax?');
    expect(saida()).toContain('Zorblax, pelo que sei, não existe.');
    expect(saida()).not.toContain('SEM TRECHO');
  });

  test('terminal mostra o título da nota lida e não imprime espaço solto antes da ferramenta', async () => {
    const { faux, s, pasta, saida } = preparar();
    guardarFonte(pasta, { ...pedidoBase, tema: 'Ajuste fino eficiente', link: 'https://arxiv.org/abs/2106.09685', arxiv: '2106.09685', tipo: 'artigo', titulo: 'LoRA: Low-Rank Adaptation' });
    faux.setResponses([
      fauxAssistantMessage([fauxText('\n\n'), fauxToolCall('ler_fonte', { id: 'arxiv-2106.09685' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('LoRA [fonte:arxiv-2106.09685].\n\n## Fontes pra seguir\n\n1. [fonte:arxiv-2106.09685] LoRA'),
    ]);
    await tratarLinha(s, 'o que é LoRA?');
    expect(saida()).toContain('← # LoRA: Low-Rank Adaptation');
    expect(saida()).not.toContain('\n\n\n');
  });

  test('comandos /acervo e /sair', async () => {
    const { s, saida } = preparar();
    expect(await tratarLinha(s, '/acervo')).toBe(true);
    expect(saida()).toContain('(acervo vazio em');
    expect(await tratarLinha(s, '/sair')).toBe(false);
  });

  test('o modelo não tem guardar_fonte: só propor_fonte', () => {
    const { s } = preparar();
    const nomes = s.ferramentas.map((f) => f.definicao.name);
    expect(nomes).toContain('propor_fonte');
    expect(nomes).toContain('modo_iniciante');
    expect(nomes).not.toContain('guardar_fonte');
  });
});

describe('busca na web', () => {
  test('buscar_web não existe com a busca desligada e existe depois do /busca ligar', async () => {
    const { faux, s, saida, exa } = preparar();
    const vistos: string[][] = [];
    const responder = (ctx: { messages: Message[] }) => {
      vistos.push(nomesDeFerramentas(ctx.messages));
      return fauxAssistantMessage('Não achei fonte.');
    };

    faux.setResponses([responder]);
    await tratarLinha(s, 'o que são closures?');
    expect(vistos[0]).not.toContain('buscar_web');
    expect(s.ferramentas.map((f) => f.definicao.name)).not.toContain('buscar_web');

    // Mesmo que o modelo tente chamar, não existe e nada sai pra Exa
    faux.setResponses([fauxAssistantMessage([fauxToolCall('buscar_web', { consulta: 'closures' })], { stopReason: 'toolUse' }), responder]);
    await tratarLinha(s, 'busque closures na web');
    expect(saida()).toContain('Ferramenta desconhecida: buscar_web');
    expect(exa.consultas).toEqual([]);

    await tratarLinha(s, '/busca ligar');
    faux.setResponses([responder]);
    await tratarLinha(s, 'o que são closures?');
    expect(vistos.at(-1)).toContain('buscar_web');
    expect(s.ferramentas.map((f) => f.definicao.name)).toContain('buscar_web');

    await tratarLinha(s, '/busca desligar');
    faux.setResponses([responder]);
    await tratarLinha(s, 'o que são closures?');
    expect(vistos.at(-1)).not.toContain('buscar_web');
  });

  test('a primeira vez explica que a consulta vai pra Exa, uma vez só', async () => {
    const { s, saida } = preparar();
    await tratarLinha(s, '/busca ligar');
    expect(saida()).toContain('vai pra Exa');
    expect(saida()).toContain('Busca na web: ligada');
    const antes = saida().length;
    await tratarLinha(s, '/busca desligar');
    await tratarLinha(s, '/busca ligar');
    expect(saida().slice(antes)).not.toContain('vai pra Exa');
  });

  test('toda consulta aparece no terminal e chega na Exa', async () => {
    const { faux, s, saida, exa } = preparar();
    await tratarLinha(s, '/busca ligar');
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('buscar_web', { consulta: 'javascript closures tutorial' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('Não achei fonte.'),
    ]);
    await tratarLinha(s, 'o que são closures?');
    expect(exa.consultas).toEqual(['javascript closures tutorial']);
    expect(saida()).toContain('→ enviando à Exa');
    expect(saida()).toContain('javascript closures tutorial');
    // A linha da consulta vem antes do resultado da ferramenta
    expect(saida().indexOf('→ enviando à Exa')).toBeLessThan(saida().indexOf('← ## Web (Exa): 5 resultado(s)'));
  });

  test('falha da Exa volta como erro claro, sem fallback', async () => {
    const faux = fauxProvider();
    const models = createModels();
    models.setProvider(faux.provider);
    const saida: string[] = [];
    const s = novaSessao({
      pastaAcervo: mkdtempSync(join(tmpdir(), 'strata-sessao-')),
      models,
      modelo: faux.getModel(),
      buscar: async () => new Response('fora', { status: 503 }),
      conhecimentoLigado: false,
      prompts: carregarPrompts(),
      temChave: true,
      escrever: (t) => saida.push(t),
      cores: false,
    });
    await tratarLinha(s, '/busca ligar');
    faux.setResponses([fauxAssistantMessage([fauxToolCall('buscar_web', { consulta: 'x' })], { stopReason: 'toolUse' }), fauxAssistantMessage('Não achei fonte.')]);
    await tratarLinha(s, 'pergunta');
    expect(saida.join('')).toContain('← erro: buscar_web falhou: Exa respondeu 503');
  });
});

describe('aprovação antes de guardar', () => {
  test('fluxo A: o modelo propõe e para, o acervo fica intacto; /guardar grava e o modelo responde com o aprovado', async () => {
    const { faux, s, pasta, saida, exa } = preparar();
    exa.resposta = sseComAutores([
      { titulo: 'Closures explicadas', url: 'https://ex.com/a', autor: 'Jane Doe' },
      { titulo: 'Closures sem dono', url: 'https://ex.com/b', autor: 'N/A' },
    ]);
    await tratarLinha(s, '/busca ligar');
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('buscar_web', { consulta: 'javascript closures tutorial' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage(
        [
          fauxToolCall('propor_fonte', argsPropor()),
          fauxToolCall('propor_fonte', argsPropor({ titulo: 'Closures sem dono', link: 'https://ex.com/b', autores: [] })),
        ],
        { stopReason: 'toolUse' },
      ),
      fauxAssistantMessage('Propus dois candidatos. Aprove com /guardar os que quiser.'),
    ]);
    await tratarLinha(s, 'como funcionam closures em JavaScript?');

    expect(existsSync(join(pasta, 'fontes'))).toBe(false);
    expect(lerIndiceRaiz(pasta)).toBeNull();
    expect(s.estudo.pendentes.map((p) => p.n)).toEqual([1, 2]);
    expect(s.estudo.pendentes.map((p) => p.autorDesconhecido)).toEqual([false, true]);
    expect(saida()).not.toContain('Conferidor:');
    expect(saida()).toContain('Aguardando a sua aprovação');
    expect(saida()).toContain('autor: desconhecido');
    expect(faux.getPendingResponseCount()).toBe(0);

    // Autor desconhecido: /guardar simples recusa, avisa, não chama o modelo e não grava
    faux.setResponses([fauxAssistantMessage('NÃO DEVIA SER CHAMADO')]);
    await tratarLinha(s, '/guardar 2');
    expect(saida()).toContain('não sei quem escreveu');
    expect(saida()).toContain('/guardar 2 --autor "Nome"');
    expect(existsSync(join(pasta, 'fontes'))).toBe(false);
    expect(faux.getPendingResponseCount()).toBe(1);
    expect(s.estudo.pendentes.length).toBe(2);

    // /guardar 1 grava e inicia sozinho um turno novo, com a lista do aprovado
    let pedidoAoModelo = '';
    faux.setResponses([
      (ctx) => {
        pedidoAoModelo = ultimoUsuario(ctx.messages);
        return fauxAssistantMessage(
          'Uma closure guarda o escopo onde nasceu [fonte:web-ex.com-a].\n\n## Fontes pra seguir\n\n1. [fonte:web-ex.com-a] Closures explicadas, https://ex.com/a: comece por aqui.',
        );
      },
    ]);
    await tratarLinha(s, '/guardar 1');
    expect(pedidoAoModelo).toContain('[fonte:web-ex.com-a] Closures explicadas');
    expect(pedidoAoModelo).not.toContain('web-ex.com-b');
    expect(lerNotaFonte(pasta, 'web-ex.com-a')?.autores).toEqual(['Jane Doe']);
    expect(existsSync(join(pasta, 'fontes', 'web-ex.com-b.md'))).toBe(false);
    expect(saida()).toContain('Conferidor: ok');
    expect(s.estudo.pendentes.map((p) => p.n)).toEqual([2]);
  });

  test('propor_fonte não toca no acervo', async () => {
    const { faux, s, pasta } = preparar();
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('propor_fonte', argsPropor())], { stopReason: 'toolUse' }),
      fauxAssistantMessage('Proposto.'),
    ]);
    await tratarLinha(s, 'closures');
    expect(s.estudo.pendentes.length).toBe(1);
    expect(existsSync(join(pasta, 'fontes'))).toBe(false);
    expect(existsSync(join(pasta, 'temas'))).toBe(false);
    expect(existsSync(join(pasta, 'INDICE.md'))).toBe(false);
  });

  test('autor desconhecido: --autor põe o nome na nota; --sem-autor salva sem autor', async () => {
    const { faux, s, pasta, saida } = preparar();
    proporCandidato(pasta, s.estudo, { ...pedidoBase, autores: [] });
    proporCandidato(pasta, s.estudo, { ...pedidoBase, autores: [], titulo: 'Outro', link: 'https://ex.com/c' });
    faux.setResponses([
      fauxAssistantMessage('Não achei fonte além das aprovadas [fonte:web-ex.com-a].\n\n## Fontes pra seguir\n\n1. [fonte:web-ex.com-a] x'),
      fauxAssistantMessage('Não achei fonte além das aprovadas [fonte:web-ex.com-c].\n\n## Fontes pra seguir\n\n1. [fonte:web-ex.com-c] x'),
    ]);
    await tratarLinha(s, '/guardar 1 --autor "Maria Silva"');
    expect(lerNotaFonte(pasta, 'web-ex.com-a')?.autores).toEqual(['Maria Silva']);
    await tratarLinha(s, '/guardar 2 --sem-autor');
    expect(lerNotaFonte(pasta, 'web-ex.com-c')?.autores).toEqual([]);
    expect(readFileSync(join(pasta, 'fontes', 'web-ex.com-c.md'), 'utf8')).toContain('autores não informados');
    expect(saida()).not.toContain('não sei quem escreveu');
  });

  test('--autor com autor bloqueado é recusado; flags contraditórias também', async () => {
    const { s, pasta, saida } = preparar();
    writeFileSync(join(pasta, 'bloqueados.md'), '# meus bloqueios\n\nMaria Silva\n');
    proporCandidato(pasta, s.estudo, { ...pedidoBase, autores: [] });
    await tratarLinha(s, '/guardar 1 --autor "maria silva"');
    expect(saida()).toContain('está em bloqueados.md');
    expect(existsSync(join(pasta, 'fontes'))).toBe(false);
    await tratarLinha(s, '/guardar 1 --autor "X" --sem-autor');
    expect(saida()).toContain('não os dois');
    expect(s.estudo.pendentes.length).toBe(1);
  });

  test('/descartar registra o autor em bloqueados.md e a busca seguinte filtra esse autor', async () => {
    const { faux, s, pasta, saida, exa } = preparar();
    proporCandidato(pasta, s.estudo, pedidoBase);
    proporCandidato(pasta, s.estudo, { ...pedidoBase, autores: [], titulo: 'Sem dono', link: 'https://ex.com/b' });
    await tratarLinha(s, '/descartar 1');
    expect(lerBloqueados(pasta)).toEqual(['Jane Doe']);
    expect(saida()).toContain('Autor bloqueado: Jane Doe');

    // Autor desconhecido: só descarta e avisa que não dá pra bloquear
    await tratarLinha(s, '/descartar 2');
    expect(lerBloqueados(pasta)).toEqual(['Jane Doe']);
    expect(saida()).toContain('não dá pra bloquear por autor');
    expect(s.estudo.pendentes.length).toBe(0);

    await tratarLinha(s, '/busca ligar');
    exa.resposta = sseComAutores([
      { titulo: 'Closures explicadas', url: 'https://ex.com/a', autor: 'jane DOE' },
      { titulo: 'Closures de outra pessoa', url: 'https://ex.com/z', autor: 'João Pereira' },
    ]);
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('buscar_web', { consulta: 'closures' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('Não achei fonte.'),
    ]);
    await tratarLinha(s, 'closures?');
    const resultado = s.historico.find((m) => m.role === 'toolResult' && m.toolName === 'buscar_web');
    const texto = resultado?.role === 'toolResult' ? resultado.content.map((c) => (c.type === 'text' ? c.text : '')).join('') : '';
    expect(texto).toContain('Closures de outra pessoa');
    expect(texto).not.toContain('Closures explicadas');
    expect(texto).toContain('1 resultado(s) filtrado(s) por autor bloqueado');
    expect(saida()).toContain('filtro de autores bloqueados (1 na lista), Exa: 1 resultado(s) filtrado(s)');
  });

  test('propor autor bloqueado e propor fonte já guardada voltam como erro', async () => {
    const { faux, s, pasta, saida } = preparar();
    writeFileSync(join(pasta, 'bloqueados.md'), 'Jane Doe\n');
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('propor_fonte', argsPropor())], { stopReason: 'toolUse' }),
      fauxAssistantMessage('Não achei fonte.'),
    ]);
    await tratarLinha(s, 'closures');
    expect(saida()).toContain('← erro: O autor "Jane Doe" está bloqueado');
    expect(s.estudo.pendentes.length).toBe(0);

    guardarFonte(pasta, { ...pedidoBase, autores: ['Outra Pessoa'] });
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('propor_fonte', argsPropor({ autores: ['Outra Pessoa'] }))], { stopReason: 'toolUse' }),
      fauxAssistantMessage('Não achei fonte.'),
    ]);
    await tratarLinha(s, 'closures');
    expect(saida()).toContain('já está no acervo');
    expect(s.estudo.pendentes.length).toBe(0);
  });
});

describe('modo iniciante', () => {
  const respostaIniciante =
    'Modo iniciante: ligado.\n\nUma closure é uma função que lembra o escopo onde nasceu [candidata:web-ex.com-a]. ' +
    'Esta fonte ainda não foi aprovada por você: decida com /guardar ou /descartar.\n\n## Fontes pra seguir\n\n1. [candidata:web-ex.com-a] Closures explicadas, https://ex.com/a: comece por aqui.';

  test('/iniciante liga: aviso na tela, seção no prompt; responde já citando [candidata:id]', async () => {
    const { faux, s, pasta, saida } = preparar();
    await tratarLinha(s, '/iniciante');
    expect(s.iniciante).toBe(true);
    expect(saida()).toContain('modo iniciante: ligado');

    let promptVisto = '';
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('propor_fonte', argsPropor())], { stopReason: 'toolUse' }),
      (ctx) => {
        promptVisto = getCurrentSystemPrompt(ctx.messages);
        return fauxAssistantMessage(respostaIniciante);
      },
    ]);
    await tratarLinha(s, 'não sei nada de closures, me explica');
    expect(promptVisto).toContain('Modo iniciante: ligado');
    expect(saida()).toContain('Conferidor: ok (0 citada(s) no texto, 0 pra seguir, 1 candidata(s) ainda não aprovada(s)).');
    expect(saida()).toContain('[candidata:web-ex.com-a] (número 1) Closures explicadas');
    // A resposta saiu sem esperar, mas o acervo segue intacto
    expect(existsSync(join(pasta, 'fontes'))).toBe(false);
    expect(saida()).not.toContain('Aguardando a sua aprovação');
  });

  test('"iniciante desligar" desliga, com e sem barra, e o prompt perde a seção', async () => {
    for (const comando of ['iniciante desligar', '/iniciante desligar', 'INICIANTE DESLIGAR']) {
      const { faux, s, saida } = preparar();
      await tratarLinha(s, '/iniciante');
      expect(s.iniciante).toBe(true);
      await tratarLinha(s, comando);
      expect(s.iniciante).toBe(false);
      expect(saida()).toContain('modo iniciante: desligado');
      // Não foi tratado como pergunta ao modelo
      expect(s.usoTotal.chamadas).toBe(0);
      let prompt = 'x';
      faux.setResponses([
        (ctx) => {
          prompt = getCurrentSystemPrompt(ctx.messages);
          return fauxAssistantMessage('Não achei fonte.');
        },
      ]);
      await tratarLinha(s, 'closures?');
      expect(prompt).not.toContain('Modo iniciante: ligado');
    }
  });

  test('fora do modo iniciante, [candidata:id] é reprovada e o modelo corrige', async () => {
    const { faux, s, pasta, saida } = preparar();
    proporCandidato(pasta, s.estudo, pedidoBase);
    faux.setResponses([fauxAssistantMessage(respostaIniciante), fauxAssistantMessage('Não achei fonte.')]);
    await tratarLinha(s, 'closures?');
    expect(saida()).toContain('[candidata:web-ex.com-a] só vale com o modo iniciante ligado');
    expect(saida()).toContain('Conferidor: ok na segunda tentativa');
  });

  test('o modelo liga o modo de verdade pela ferramenta, sem quebrar a ordem chamada/resultado', async () => {
    const { faux, s, saida } = preparar();
    let promptNoSegundoPasso = '';
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('modo_iniciante', { ligado: true })], { stopReason: 'toolUse' }),
      (ctx) => {
        promptNoSegundoPasso = getCurrentSystemPrompt(ctx.messages);
        return fauxAssistantMessage('Modo iniciante: ligado. Não achei fonte sobre isso ainda.');
      },
    ]);
    await tratarLinha(s, 'não sei nada de programação');
    expect(s.iniciante).toBe(true);
    expect(saida()).toContain('>>> modo iniciante: ligado <<<');
    expect(promptNoSegundoPasso).toContain('Modo iniciante: ligado');
    // A mensagem de sistema vem depois do resultado da ferramenta, nunca entre ela e a chamada
    expect(s.historico.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'toolResult', 'system', 'assistant']);

    faux.setResponses([fauxAssistantMessage([fauxToolCall('modo_iniciante', { ligado: false })], { stopReason: 'toolUse' }), fauxAssistantMessage('Não achei fonte.')]);
    await tratarLinha(s, 'já entendi o básico, pode desligar');
    expect(s.iniciante).toBe(false);
    expect(saida()).toContain('>>> modo iniciante: desligado <<<');
  });
});

describe('preferências e config', () => {
  test('preferencias.md entra no prompt antes de buscar, e edição à mão vale na pergunta seguinte', async () => {
    const pasta = mkdtempSync(join(tmpdir(), 'strata-prefs-'));
    writeFileSync(join(pasta, 'preferencias.md'), 'Aprendo melhor com exemplos curtos e sem vídeo.\n');
    const { faux, s } = preparar(false, pasta);
    const prompts: string[] = [];
    const ver = (ctx: { messages: Message[] }) => {
      prompts.push(getCurrentSystemPrompt(ctx.messages));
      return fauxAssistantMessage('Não achei fonte.');
    };
    faux.setResponses([ver]);
    await tratarLinha(s, 'closures?');
    expect(prompts[0]).toContain('## Preferências da pessoa (preferencias.md)');
    expect(prompts[0]).toContain('Aprendo melhor com exemplos curtos e sem vídeo.');

    writeFileSync(join(pasta, 'preferencias.md'), 'Prefiro documentação oficial.\n');
    faux.setResponses([ver]);
    await tratarLinha(s, 'closures?');
    expect(prompts[1]).toContain('Prefiro documentação oficial.');
    expect(prompts[1]).not.toContain('exemplos curtos');
  });

  test('sem preferencias.md não há seção e o arquivo não é criado', async () => {
    const { faux, s, pasta } = preparar();
    let prompt = '';
    faux.setResponses([
      (ctx) => {
        prompt = getCurrentSystemPrompt(ctx.messages);
        return fauxAssistantMessage('Não achei fonte.');
      },
    ]);
    await tratarLinha(s, 'closures?');
    expect(prompt).not.toContain('## Preferências da pessoa (preferencias.md)');
    expect(existsSync(join(pasta, 'preferencias.md'))).toBe(false);
    expect(existsSync(join(pasta, 'bloqueados.md'))).toBe(false);
  });

  test('/busca ligar sempre grava busca_web: true no config que vale, sem perder as outras chaves', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'strata-cfg-'));
    const caminho = join(dir, 'config.json');
    writeFileSync(caminho, JSON.stringify({ modelo: 'deepseek-v4-flash', conhecimento_ligado: true, acervo: 'meu-acervo' }));
    process.env.STRATA_CONFIG = caminho;
    const { s, saida } = preparar();
    await tratarLinha(s, '/busca ligar sempre');
    expect(JSON.parse(readFileSync(caminho, 'utf8'))).toEqual({
      modelo: 'deepseek-v4-flash',
      conhecimento_ligado: true,
      acervo: 'meu-acervo',
      busca_web: true,
    });
    expect(s.buscaLigada).toBe(true);
    expect(saida()).toContain(`Gravei busca_web: true em ${caminho}`);
  });

  test('/busca ligar sempre cria o config se não existir', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'strata-cfg-'));
    const caminho = join(dir, 'novo', 'config.json');
    process.env.STRATA_CONFIG = caminho;
    const { s } = preparar();
    await tratarLinha(s, '/busca ligar sempre');
    expect(JSON.parse(readFileSync(caminho, 'utf8'))).toEqual({ busca_web: true });
  });

  test('/busca ligar (sem "sempre") não grava nada', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'strata-cfg-'));
    const caminho = join(dir, 'config.json');
    process.env.STRATA_CONFIG = caminho;
    const { s } = preparar();
    await tratarLinha(s, '/busca ligar');
    expect(existsSync(caminho)).toBe(false);
  });
});
