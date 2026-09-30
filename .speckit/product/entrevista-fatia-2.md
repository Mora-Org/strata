---
dono: Cesar
atualizado: 2026-09-30
status: em andamento
---

# Entrevista da fatia 2

Falas literais do César. O plano da fatia 2 nasce daqui.

## Rodada 1 (30/09/2026)

**Das cinco candidatas (julgamento da fonte, busca de aulas e matérias, janela, modo Ação, conselheiro de modelos), qual faria mais falta?**

> "o 2 com certeza encontrar material de qualidade é ótimo"

**Como ele diz que uma fonte era ruim, e o que faz pra ela não voltar?**

> "Só manteria num .md pra não pegar artigos desse escritor ou material n precisa se artigo, programação quase n existe em artigo cientifico"

**Artigo e tutorial têm o mesmo peso?**

> "os dois tem o mesmo peso e não vejo diferença só que tutorial é mais facil de filtrar pra nunca olhar"

**O terminal basta?**

> "Pra mim terminal serve mas eu n mostraria pros meus amigos sem tela"

## Rodada 2 (30/09/2026)

**A busca na web manda a consulta a um terceiro (a Exa). Como tratar?**

> "desligada por padrão mas facil de ligar pra sempre se a pessoa quiser"

**O que faz um material ser de qualidade?**

> "isso é próprio oq te faz aprender muda de pessoa pra pessoa"

**O bloqueio é por site, por autor ou por material?**

> "por autor"

**O Strata guarda todos os materiais achados ou só os aprovados?**

> "só os que a pessoa aprovar"

## Rodada 3 (30/09/2026)

**Quando o resultado não traz o autor, o que o Strata faz?**

> "avisar que não sabe quem escreveu, e pedir a validação da pessoa antes de salvar"

**Mostrar só os candidatos e esperar a aprovação antes de responder (a), ou responder já e pedir a aprovação depois (b)?**

> "a mas a pessoa pode usar um modo B se ela disser que n sabe nada do assunto"

**O modelo escolhe onde procurar (web, arXiv), ou a busca na web só roda quando a pessoa pedir?**

> "Sim, o modelo muda, mas pergunta pra pessoa se ela prefere tutoriais ou artigos se fizer sentido"

## Rodada 4 (30/09/2026)

**Como o modo B (iniciante) aparece e desliga?**

> "com o modo iniciante o chat aparece na tela q vc tá com modo iniciante ligado e a ia fala, quando vc coloca iniciante desligar ele desliga"

**Aval ao plano da fatia 2.**

> "aval total"

## O que essas respostas decidem

- A fatia 2 é a busca de material de qualidade na web: aulas, tutoriais, documentação e artigos, com o mesmo peso. Programação quase não existe em artigo científico, então o arXiv passa a ser uma fonte entre várias.
- O julgamento do aluno vira um arquivo `.md` com o que ele não quer ver (um escritor, um site, um material), lido em toda busca. Sai da lista de fatias futuras e entra nesta, na forma mais simples.
- A janela vira a fatia 3, antes de mostrar o Strata aos amigos.

## Achados que cabem nesta fatia

- O OpenCode faz a busca chamando o servidor MCP público da Exa (`https://mcp.exa.ai/mcp`), com chave opcional. Testado em 30/09/2026 sem chave: HTTP 200 em 4,8 s, devolvendo título, endereço, data, autor e trechos (consulta sobre closures em JavaScript).
- Toda busca na web manda o texto da consulta a um terceiro. Isso encosta na regra que nenhum config muda (nada sai além do que vai ao provedor escolhido, sem terceiro escondido). O serviço de busca precisa ser visível e escolhido pela pessoa.
