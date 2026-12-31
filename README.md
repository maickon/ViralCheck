# ViralCheck

Extensão grátis para o Chrome que encontra canais pequenos e novos do YouTube com vídeos muito acima do tamanho deles e explica, em português simples, o que esses vídeos têm em comum.

**[Guia completo para iniciantes](https://maickon.github.io/ViralCheck/)**: instalação, chave grátis, explicação de cada tela, como aplicar no seu canal e prompts de ajuda.

![Tela inicial do ViralCheck com dados fictícios](docs/img/capa.webp)

## Instalar

1. [Baixe o ZIP](https://github.com/maickon/ViralCheck/archive/refs/heads/master.zip) e extraia em um lugar fixo.
2. Abra `chrome://extensions` e ligue o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e escolha a pasta que contém o `manifest.json`.
4. A tela **Ajustes** abre sozinha com o passo a passo da chave grátis da YouTube Data API v3.

## Telas

- **Início:** o maior destaque de cada canal, em lista compacta, com filtros de categoria, período e formato.
- **Guia:** um para Shorts e outro para vídeos longos. Mostra só os padrões que separam os virais de canais parecidos que não viralizaram, calculados no próprio navegador. A comparação começa com 15 canais que não viralizaram e fica mais firme a partir de 40 de cada lado.
- **Descobrir:** busca por temas e filtros. Mantenha a aba aberta durante a busca.
- **Canal:** análise de um canal, com ganhos estimados, indicação de "provavelmente monetizado" e a opção de pedir a explicação a uma IA grátis e colar a resposta de volta.
- **Radar:** no YouTube, um selo verde marca os vídeos que passam nos seus filtros.

![Tela Guia com dados fictícios](docs/img/guia.webp)

## Privacidade e limites

Não há servidor: os dados e a chave ficam no seu navegador. O plugin consulta o YouTube com a sua chave e, na tela do canal, lê a página pública de 3 vídeos, sem a sua conta, para saber se aceitam anúncios. Ganhos e monetização são estimativas. Os padrões mostram o que acompanha os vídeos virais, não garantem resultado. O YouTube não divulga retenção, cliques na miniatura nem origem das views de canais de terceiros.

## Desenvolvimento

JavaScript puro, sem etapa de build. O desenho e a estrutura estão em [PLANO.md](PLANO.md). Testes com Node 22 ou mais novo: `npm test`.

Projeto independente, sem ligação com o YouTube ou o Google.
