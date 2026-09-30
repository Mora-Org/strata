---
dono: Cesar
atualizado: 2026-09-30
status: proposta, espera respostas e aval total
---

# Plano da fatia 2: material de qualidade da web, com aprovação

Base: [`entrevista-fatia-2.md`](../product/entrevista-fatia-2.md). Nada aqui vale antes do aval
total do César.

## O que a fatia entrega

O César pergunta sobre um conceito de programação. O Strata busca na web aulas, tutoriais,
documentação e artigos, todos com o mesmo peso, e mostra os candidatos com título, autor,
endereço e por que podem servir. Só entra no acervo o que a pessoa aprovar. Um autor que a
pessoa descartou fica num arquivo `.md` e nunca mais aparece em busca nenhuma.

Ficam para depois: a janela (fatia 3), o modo Ação e o conselheiro de modelos.

## Decisões já tomadas (falas do César)

1. A busca na web vem desligada e é fácil ligar de vez.
2. Artigo e tutorial têm o mesmo peso.
3. A qualidade do material é própria de cada pessoa.
4. O bloqueio é por autor, num arquivo `.md`.
5. Só entra no acervo o que a pessoa aprovar.

## Proposta de desenho (minha, espera aval)

### Busca na web

- [NEW] `harness/src/web.ts`. Chama o servidor MCP público da Exa (`https://mcp.exa.ai/mcp`) com
  uma chamada JSON da ferramenta `web_search_exa`. Testado em 30/09/2026 sem chave: HTTP 200 em
  4,8 s, devolvendo título, endereço, data, autor e trechos.
- [MODIFY] `harness/src/config.ts`: nova chave `busca_web`, desligada por padrão.
- [MODIFY] `harness/src/main.ts`: comando `/busca ligar` (vale para a sessão) e
  `/busca ligar sempre` (grava `busca_web: true` no config, que é o "ligar de vez").
- Toda busca mostra no terminal a consulta que saiu para a Exa. Na primeira vez que a busca é
  ligada, o programa explica que o texto da consulta vai para um terceiro.
- [MODIFY] `harness/src/ferramentas.ts`: ferramenta `buscar_web`, registrada só com a busca ligada.

### Aprovação antes de guardar

- Hoje o modelo chama `guardar_fonte` sozinho. Passa a chamar `propor_fonte`, que guarda o
  candidato numa lista pendente da sessão, sem tocar no acervo.
- Comandos: `/guardar 1 3` grava os candidatos aprovados; `/descartar 2` descarta e registra o
  autor no arquivo de bloqueio.
- [MODIFY] `harness/src/acervo.ts` e `harness/src/ciclo.ts` para a lista pendente.

### Bloqueio por autor

- [NEW] arquivo `acervo/bloqueados.md`, um autor por linha, que a pessoa também pode editar.
- Toda busca filtra os resultados cujo autor está no arquivo, sem diferenciar maiúsculas.

### Como cada pessoa diz o que é bom para ela

- [NEW] arquivo `acervo/preferencias.md`, texto livre que a pessoa escreve ("como eu aprendo").
  O prompt do modo de estudo o lê antes de buscar.

## Critério de aceite (provisório)

1. Com a busca desligada, `buscar_web` não existe para o modelo e nada sai para a Exa.
2. Com a busca ligada, cada consulta aparece no terminal antes de sair.
3. Pergunta de programação: o modelo propõe candidatos, e o acervo não muda até `/guardar`.
4. `/descartar` põe o autor em `bloqueados.md`, e uma nova busca não traz mais material dele.
5. `bun test` verde sem rede, com respostas da Exa gravadas como fixture.
6. Rodada real com o modelo, conferida nas transcrições.

## Perguntas abertas

Ver a mensagem que acompanha este plano.
