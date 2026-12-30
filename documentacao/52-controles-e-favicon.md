# Controles e favicon do VTT

## Objetivo e decisões

A revisão cobre a página de acesso, o painel de campanhas, a mesa, os formulários de cenários, os diálogos, os personagens e as fichas. O tema usa superfícies escuras, foco lilás, marcas de seleção com contraste e ações destrutivas em rosa.

`App.vue` carrega a base e `controls.css` para todas as rotas. Isso também alcança diálogos e menus renderizados fora da árvore da página. A janela separada da ficha copia os estilos e o favicon. Os campos posicionados sobre imagens de ficha mantêm a transparência e a escala próprias.

Os campos de texto, número, senha, cor, caixas de seleção, rádios, botões e controles deslizantes mantêm a semântica HTML. O CSS redefine a aparência e mantém o uso por teclado. A posição das barras de opacidade usa o próprio valor do formulário. As barras de rolagem usam propriedades padrão e uma variante para navegadores com suporte a pseudo-elementos WebKit. O sistema operacional ainda controla a exibição de barras sobrepostas e as janelas de seleção de cor e arquivo.

`ImagePicker.vue` coloca o campo de arquivo sobre a área de envio personalizada. O próprio input recebe clique, foco e arquivos arrastados. A legenda visível interferiu na busca pelo nome exato do campo no primeiro teste. Cada campo recebeu um nome acessível explícito. `FloorPicker.vue` reutiliza `FilterSelect.vue` para pesquisar andares. `ConfirmAction.vue` reúne as confirmações de descarte de alterações e exclusão de cenário ou andar, com foco inicial em Cancelar.

O favicon PNG de 160 × 160 é a estrela já usada em `apps/api/src/email-logo.ts`. A referência em `index.html` permite que o Vite gere a URL de produção. Nenhuma dependência nova foi instalada no projeto.

## Como conferir

1. Use Tab no login, confirme a indicação de foco e veja a estrela na aba. Abra uma campanha e confira a rolagem do chat.
2. Em Cenários, teste a névoa, a iluminação, a cor do grid e a opacidade. Verifique se o controle deslizante acompanha o número.
3. Em Fundo, pesquise um andar, abra a confirmação de exclusão e cancele com Escape.
4. Edite um personagem, selecione uma imagem, abra a ficha em outra janela e confira seleção, marcação e rolagem. As alterações visuais não exigem migração do banco.

## Validação em 30/12/2026

- Em `apps/web`, passaram `pnpm test` (44 testes), `pnpm typecheck` e `pnpm build`.
- O Chromium abriu o login compilado com 375 e 1280 px de largura. O favicon foi decodificado, a navegação por Tab passou de e-mail para senha e não houve rolagem horizontal.
- O teste focado de andares verificou o seletor, cancelamento e confirmação da exclusão, além de escadas e visão.
- Passou `pnpm --filter @vtt/api test:sheet-browser` no servidor local. Execute esse teste separado do build, pois a recompilação do Quasar pode recarregar a página no meio da edição.
- A comparação do grid quadrado antes e depois do hexagonal registrou 42 pixels diferentes, todos na área do seletor de andares sobreposto ao mapa. No Chromium a captura de um elemento inclui o que estiver na frente dele. A captura dessa comparação oculta o seletor apenas durante a foto e mantém a igualdade exata dos pixels. O fluxo de andares testa o seletor visível, a lista por perfil e as duas escolhas da confirmação.
- Passou a suíte completa `pnpm --filter @vtt/api test:browser` no Chromium. Para testar o duplo clique depois do upload, a automação aguarda o objeto aparecer na lista e o salvamento terminar antes de interagir com o mapa.
