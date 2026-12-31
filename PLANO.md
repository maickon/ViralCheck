# ViralCheck: plano

**Objetivo:** achar canais pequenos e novos do YouTube com vídeos muito acima do tamanho deles e descobrir o que esses vídeos têm em comum.

## Como a busca é eficiente

| Recurso da API (grátis) | Limite por dia | Uso no ViralCheck |
|---|---|---|
| `search.list` | 100 chamadas (até 50 resultados cada) | Só para descobrir candidatos |
| `channels`, `videos`, `playlistItems`, `commentThreads` | 10.000 chamadas (até 50 itens cada) | Conferir, medir e analisar |

1. **Vários caminhos por tema.** Cada tema é buscado por canais recém-criados e por vídeos em janelas de tempo diferentes, para que os canais grandes não ocupem todos os resultados.
2. **Orçamento adaptativo.** Depois de testar cada caminho, as buscas restantes vão para os que mais renderam.
3. **Filtro barato primeiro.** O canal é conferido (tamanho e idade) antes dos vídeos. Canais já vistos vêm do banco local.
4. **Radar.** Enquanto você navega no YouTube, a extensão confere os vídeos da tela sem gastar nenhuma busca.

## O que conta como achado

Um canal dentro dos limites de inscritos e idade, com ao menos um vídeo que passe em **views mínimas** e em **views ÷ inscritos**. A nota (0 a 100) soma desproporção (40), alcance (20), juventude do canal (20) e repetição do feito (20).

## Como a "fórmula" é investigada

- **Dentro do canal:** os virais são comparados com os vídeos normais *do mesmo canal*. Olhar só para virais engana: se todos os vídeos têm emoji, emoji não explica nada.
- **Entre canais:** a diferença é calculada em cada canal e depois se verifica se ela se repete em muitos deles.
- **Contra quem não viralizou:** 1 em cada 5 buscas procura, por data, canais do mesmo tema, tamanho e idade, com 5 vídeos ou mais e nenhum acima de 10 mil views. Um padrão só é "diferencial" se separar os virais deles. A comparação embaralha os rótulos dentro de cada tema, para uma mania do tema não passar por segredo.
- **Guia local:** um para Shorts e outro para vídeos longos, com dezenas de padrões de duração, título, palavras, miniatura, descrição e horário. Cada canal tem o mesmo peso; testes de permutação e a correção de Benjamini-Hochberg (5%) descartam coincidências, e só o que passa aparece aberto; o texto das dicas é montado por regras, sem IA externa.
- **IA grátis:** prompt pronto para colar em qualquer chat (com um painel de miniaturas para anexar) e importação do JSON de resposta. Opcional: chave grátis do Gemini para fazer em um clique.

## Ganhos e monetização

- **Ganhos:** views de longos e de Shorts × faixa por mil views do país do público. A IA só classifica nicho e público; a conta é local. As faixas ficam em `src/money.js`, com as fontes.
- **Monetizado?** Cruza inscritos (1.000), alcance (4.000 horas ou 10 milhões de views em Shorts) e o campo `yt_ad` da página do vídeo. Em uma amostra de 65 vídeos, o sinal apareceu em 1 de 16 com menos de 1.000 inscritos e em 24 de 30 com mais de 100 mil. Não é oficial: página inesperada conta como "não verificado".

## Limites

A API pública não mostra retenção, CTR da miniatura, origem do tráfego nem a transcrição de vídeos de terceiros. O resultado são **padrões associados** à viralização, bons para gerar hipóteses e testar, não uma prova de causa.

## Estrutura

```
ViralCheck/
  manifest.json      Manifest V3, sem etapa de build
  background.js      abre o painel e atende o radar
  content.js         radar dentro do YouTube
  app.html/css/js    painel
  src/db.js          IndexedDB
  src/api.js         API do YouTube, Gemini e contador de cota
  src/metrics.js     detecção, nota, análise do canal e agregação da fórmula
  src/engine.js      motor de descoberta
  src/guide.js       estatística entre canais e texto do guia
  src/prompts.js     prompts e leitura do JSON da IA
  src/money.js       ganhos estimados e chance de monetização
  src/thumbs.js      painel de miniaturas
tests/               node --test
```
