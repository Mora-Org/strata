import { existeFonte, idDaFonte, type PedidoGuardar } from './acervo.ts';

// Candidato que o modelo propôs e a pessoa ainda não aprovou. Vive só na sessão: o acervo não é tocado.
export interface Pendente {
  // Número que a pessoa usa em /guardar e /descartar. Não se reaproveita dentro da sessão.
  n: number;
  // Id que a fonte terá no acervo; o modelo cita como [candidata:<id>] enquanto ela for pendente
  id: string;
  pedido: PedidoGuardar;
  // Sem autor conhecido não dá pra bloquear por autor nem salvar sem a validação da pessoa
  autorDesconhecido: boolean;
}

export interface EstadoEstudo {
  pendentes: Pendente[];
  proximo: number;
  // Quantos candidatos o modelo propôs no turno em andamento (zera a cada pergunta)
  propostosNoTurno: number;
}

export function novoEstado(): EstadoEstudo {
  return { pendentes: [], proximo: 1, propostosNoTurno: 0 };
}

export function proporCandidato(pasta: string, e: EstadoEstudo, pedido: PedidoGuardar): { pendente: Pendente; atualizado: boolean } {
  const id = idDaFonte(pedido);
  if (existeFonte(pasta, id)) throw new Error(`propor_fonte: [fonte:${id}] já está no acervo. Cite como [fonte:${id}], sem propor de novo.`);
  const autores = pedido.autores.map((a) => a.trim()).filter(Boolean);
  const novo = { id, pedido: { ...pedido, autores }, autorDesconhecido: autores.length === 0 };
  const existente = e.pendentes.find((p) => p.id === id);
  e.propostosNoTurno += 1;
  if (existente) {
    Object.assign(existente, novo);
    return { pendente: existente, atualizado: true };
  }
  const pendente: Pendente = { n: e.proximo++, ...novo };
  e.pendentes.push(pendente);
  return { pendente, atualizado: false };
}

export function acharPendente(e: EstadoEstudo, n: number): Pendente | undefined {
  return e.pendentes.find((p) => p.n === n);
}

export function tirarPendente(e: EstadoEstudo, n: number): void {
  e.pendentes = e.pendentes.filter((p) => p.n !== n);
}

export function descreverPendente(p: Pendente): string {
  const autor = p.autorDesconhecido ? 'desconhecido' :p.pedido.autores.slice(0, 3).join(', ') + (p.pedido.autores.length > 3 ? ' et al.' : '');
  const ano = p.pedido.ano ? ` (${p.pedido.ano})` : '';
  return `[${p.n}] ${p.pedido.titulo}${ano}\n    autor: ${autor}\n    ${p.pedido.link}\n    serve pra: ${p.pedido.praQueServe}`;
}
