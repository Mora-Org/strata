---
dono: Cesar
atualizado: 2026-09-30
status: aprovado pelo César em 2026-09-30 ("aval total"), em implementação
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
6. Quando o resultado não traz o autor, o Strata avisa que não sabe quem escreveu e pede a validação da pessoa antes de salvar.
7. O fluxo padrão é o A: o Strata mostra só os candidatos, espera a aprovação e só então responde. Existe um modo B, para quem diz que não sabe nada do assunto: responde já e pede a aprovação depois.
8. O modelo escolhe onde procurar (web ou arXiv e Crossref) e pergunta à pessoa se prefere tutoriais ou artigos quando isso fizer sentido.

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
- Fluxo A (padrão): o modelo busca, propõe os candidatos numerados (título, autor, endereço, por
  que pode servir) e para. Não responde ao conceito. A pessoa aprova com `/guardar`, e só então
  o modelo responde com o que foi aprovado.
- Fluxo B: o modelo responde já e depois propõe os candidatos. Como a resposta cita material que
  ainda não está no acervo, nesse modo a citação sai como `[candidata:id]`, o conferidor aceita
  candidata só nesse modo, e o texto precisa dizer que ela ainda não foi aprovada. A regra
  "toda fonte citada existe" continua valendo: a candidata existe na lista da sessão.
- O fluxo B se chama modo iniciante. Decidido pelo César em 30/09/2026: o chat mostra na tela
  que o modo iniciante está ligado e a IA avisa isso na conversa. A pessoa liga com o comando
  `/iniciante` ou dizendo que não sabe nada do assunto (o modelo reconhece e chama uma
  ferramenta que liga o modo de verdade). Escrever "iniciante desligar" (com ou sem a barra)
  desliga e volta ao fluxo A. O estado aparece no terminal sempre que muda.

### Bloqueio por autor

- [NEW] arquivo `acervo/bloqueados.md`, um autor por linha, que a pessoa também pode editar.
- Toda busca filtra os resultados cujo autor está no arquivo, sem diferenciar maiúsculas.
- Resultado sem autor (a Exa devolveu `N/A` na consulta de teste) não pode ser filtrado. Ele
  aparece marcado como "autor desconhecido", o Strata diz que não sabe quem escreveu, e a
  pessoa precisa validar antes de ele ser salvo. A pessoa pode informar o autor ao validar, e
  ele vai para a nota da fonte.

### Onde procurar

- O modelo escolhe entre a web e o arXiv e o Crossref conforme o assunto. Quando faz sentido,
  ele termina o turno perguntando se a pessoa prefere tutoriais ou artigos, sem ferramenta
  nova: é instrução em `modos/estudo.md`.

### Como cada pessoa diz o que é bom para ela

- [NEW] arquivo `acervo/preferencias.md`, texto livre que a pessoa escreve ("como eu aprendo").
  O prompt do modo de estudo o lê antes de buscar.

## Critério de aceite (provisório)

1. Com a busca desligada, `buscar_web` não existe para o modelo e nada sai para a Exa.
2. Com a busca ligada, cada consulta aparece no terminal antes de sair.
3. Pergunta de programação no fluxo A: o modelo propõe candidatos e não responde, e o acervo não muda até `/guardar`. Depois do `/guardar`, ele responde citando só o que foi aprovado.
4. `/descartar` põe o autor em `bloqueados.md`, e uma nova busca não traz mais material dele.
5. Candidato sem autor aparece como "autor desconhecido" e não é salvo sem validação.
6. Fluxo B (`/iniciante` ou a pessoa dizendo que não sabe nada): a resposta vem primeiro, as citações saem como `[candidata:id]` e o texto diz que não foram aprovadas.
7. `bun test` verde sem rede, com respostas da Exa gravadas como fixture.
8. Rodada real com o modelo, conferida nas transcrições, cobrindo o fluxo A e o fluxo B, e sem travessão nem negrito.

## Perguntas abertas

Nenhuma.
