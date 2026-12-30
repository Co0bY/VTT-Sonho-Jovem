# Andares do mapa

O cenário mantém o grid e a escala em comum. Cada participante escolhe a altura que observa. Essa preferência não movimenta personagens. Os níveis usam os mesmos mecanismos de visão, colisão, exploração, edição de paredes e histórico do cenário original. O andar 1 preserva o cenário anterior.

## Como usar

1. Como mestre, mude a camada para **Fundo**. O seletor no canto inferior direito oferece os andares 1 a 10, inclusive os vazios.
2. Escolha o andar e use **Adicionar fundo** ou **Trocar fundo**. Use um PNG com transparência real. Uma área pintada de branco continua opaca. Um andar sem fundo próprio permite observar os inferiores.
3. Desenhe as paredes e posicione os tokens no andar desejado. A configuração de fundo no menu Cenários corresponde ao andar 1. A edição no tabuleiro transforma somente a imagem do andar atual.
4. Na camada **Geral**, cada jogador escolhe entre os andares com conteúdo disponível. Só a visualização da própria conta muda. O seletor não transporta tokens. Para interagir com um token, porta ou janela, selecione o andar desse elemento.

## Decisões de implementação

Em `database.ts` e `scenes.ts`, cada andar adicional é um registro de cenário subordinado ao principal, criado sob demanda. A lista de cenários, as pastas e a ativação da campanha tratam o conjunto como um único cenário. A preferência em `tabletop_floor_views` combina cenário e usuário. A estrutura reaproveita as restrições por cenário do servidor. Dimensões, escala, grid, iluminação ambiente e ativação da névoa são compartilhados. Paredes, desfazer, tokens, objetos e memória de exploração são independentes. Reduzir o mapa precisa respeitar o conteúdo de todos os andares.

O servidor em `app.module.ts` calcula visibilidade por andar e filtra os tokens de cada um. Conteúdo exclusivo do mestre não libera uma altura para jogadores. O cliente recebe o andar atual e os inferiores para compor a imagem. Em `TabletopBoard.vue`, o PixiJS desenha de baixo para cima. A transparência do PNG recorta os pixels inferiores e uma sombra azulada suave diferencia os planos. Os nomes e marcadores inferiores são omitidos para evitar que apareçam por uma abertura quando o corpo do token está coberto. O jogador precisa ter visão através das áreas correspondentes de cada piso com névoa. Se não tiver visão no andar atual, áreas não exploradas permanecem pretas.

A transparência é um efeito de composição visual. Um piso opaco não serve para esconder dados confidenciais de um jogador que também tem acesso ao andar inferior. Use a camada Mestre para conteúdo privado.

## Testes

A integração de cenários exercita os limites 1 e 10, a proibição de acessar alturas vazias, a troca independente entre mestre e jogador, a separação de barreiras, a névoa e a exclusão conjunta. O teste focado no Chromium compara pixels de dois tokens inferiores. Um fica atrás de uma parte opaca e o outro aparece através da abertura. Uma parede no andar de baixo oculta o segundo token com a névoa ligada e sua remoção o revela.
