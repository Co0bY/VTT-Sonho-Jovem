# Paredes, portas e janelas

## Construção pelo mestre

Na barra esquerda da mesa, clique no ícone de tijolos **Paredes, portas e janelas**. A ferramenta ativa a camada de mapa **Fundo**. No painel, escolha a estrutura e arraste no mapa. Há linha, lápis à mão livre, retângulo, elipse e triângulo. No grid quadrado é possível encaixar as pontas nos vértices. O botão direito arrasta a câmera e Esc cancela o traço.

Para criar uma passagem, deixe um vão entre duas paredes. Desenhe a porta ou a janela nesse vão. Uma parede contínua por baixo da abertura continua bloqueando o caminho. Uma porta gira 90° no sentido horário em torno do primeiro ponto. Inverta o sentido do desenho se precisar trocar a dobradiça. A folha aberta passa a ocupar a posição girada. A janela aberta permanece no lugar e libera o movimento.

Use **Editar** para selecionar, arrastar, alterar propriedades, abrir, fechar ou excluir. Clique em **Salvar estrutura** para gravar mudanças de tipo e permissões. **Concluir e voltar à camada Geral** encerra o desenho. A estrutura pertence ao cenário mesmo quando a interação acontece na camada Geral.

| Estrutura | Movimento | Visão e luz |
| --- | --- | --- |
| Parede | Bloqueia | Bloqueia |
| Porta | A folha bloqueia na posição atual | Bloqueia, salvo com **Permitir visão** |
| Janela fechada | Bloqueia | Passam |
| Janela aberta | Passa | Passam |

## Interação e visão

Marque **Permitida interação** para autorizar jogadores. Com a ferramenta de seleção na camada Geral, clique na abertura. O sinal de mais indica que é possível abrir e o de menos permite fechar. A API exige um token da camada Geral controlado pelo jogador a até 1,5 célula do vão. O mestre pode acionar aberturas independentemente da distância. Uma solicitação atrasada não inverte uma abertura que já mudou.

Ative **Névoa de batalha** no cenário para restringir o mapa dos jogadores. O contorno do mestre, a visão atual, a memória de exploração e a luz emitida consideram as estruturas. Ao fechar a porta, o espaço visitado fica escurecido e os tokens que saíram da visão ficam ocultos. A restrição de movimento funciona mesmo com a névoa desligada.

## Como funciona

- Cada cenário guarda em `barriers` os pontos e o estado das estruturas. A camada Fundo é implícita. Cenários anteriores recebem uma lista vazia. A API valida tipo, coordenadas, permissões e cenário ativo. O limite é 256 segmentos por desenho e 1024 por cenário.
- `barrier-geometry.ts` calcula a distância entre o token e os segmentos, o giro e as interseções. A colisão verifica o caminho inteiro e usa metade do menor lado do token como raio. Isso evita saltar uma parede arrastando até um ponto distante. A edição de mapa pelo mestre continua independente do movimento na camada Geral.
- `token-vision.ts` verifica a linha de visão na API. No navegador, `wall-vision.ts` lança raios para as extremidades das paredes e calcula o primeiro encontro de cada raio. O polígono resultante recorta as áreas iluminadas e visíveis. O código geométrico é compartilhado entre API e web.
- O cenário envia a geometria ao navegador para renderização e prévia da colisão. A névoa é visual e não protege o arquivo do mapa nem a geometria contra inspeção. Use a camada Mestre para itens secretos.

## Validações

- `pnpm --filter @vtt/web test` passou com 35 testes. Os novos casos cobrem os dois tipos de porta, janela aberta e fechada, raio do token junto aos cantos, interação e luz barrada.
- Os builds da API e da web e `pnpm --filter @vtt/web typecheck` passaram. O TypeScript da API reescreve a extensão dos imports compartilhados na compilação, mantendo compatibilidade com os testes que carregam os fontes diretamente.
- A integração de cenários passou. Verificou autorização, tentativa de atravessar uma parede com um movimento longo, interação distante ou sem permissão, clique repetido, passagem após abrir e redução indevida do mapa.
- A suíte completa da mesa passou no Chromium. O mestre desenhou e editou estruturas. O jogador acionou a porta, viu a área antes preta ficar nítida e depois escurecida, abriu a janela e atravessou o vão. Uma execução anterior excedeu o tempo de espera ao editar outro cenário. A repetição integral passou. Uma verificação adicional no Chromium conferiu lápis, elipse e triângulo.

## Borracha e desfazer

Abra **Paredes, portas e janelas** como mestre e escolha **Borracha**. Clique ou arraste para apagar as estruturas que o círculo tocar. Marque **Apagar só um trecho da parede** para abrir um vão com a largura de uma célula. A borracha recorta os segmentos da parede nas interseções com o círculo. Portas e janelas são peças únicas e saem por inteiro nos dois modos. Esc cancela o gesto antes de soltar.

No editor, **Ctrl+Z**, **Cmd+Z** ou o botão **Desfazer** revertem a última criação, edição, movimentação ou exclusão de estrutura. Uma passada da borracha conta como uma única ação mesmo quando remove várias peças. Durante um desenho, o atalho cancela primeiro o traço em andamento. Textos, chat e diálogos mantêm seus atalhos próprios.

O PostgreSQL guarda até 30 alterações por cenário em `barrier_undo`, inclusive após recarregar a mesa. O histórico começa a partir desta atualização. A API guarda os itens removidos com suas posições e os identificadores das peças novas. Assim, desfazer reconstitui apenas o que mudou. Abrir e fechar não entra no histórico. Uma edição desfeita mantém o estado atual da abertura do mesmo tipo. O identificador da última operação impede que um clique atrasado desfaça outra alteração.

Passaram os builds, a tipagem, os 37 testes unitários, a integração de cenários e a suíte completa da mesa no Chromium. A integração confirmou que uma única ação restaura várias peças, que um jogador não pode apagar ou desfazer e que uma porta aberta por ele preserva o estado ao desfazer a edição. O Chromium apagou uma porta, restaurou com Ctrl+Z, recortou uma parede e desfez o corte pelo botão.

## Contornos e pontos de edição

O objetivo é representar obstáculos como troncos. Em uma parede fechada, a orientação dos vértices identifica a entrada e a saída de cada raio. A opção de mostrar o interior ignora a entrada apenas na visão. A colisão continua testando todas as bordas. O histórico guarda a estrutura completa por gesto.

Em **Paredes → Formas geométricas**, escolha uma das sete figuras e arraste na diagonal. O círculo e o quadrado usam o lado menor da área arrastada para manter a proporção. Para árvores, marque **Exibir o que tem dentro, mas não o que tem atrás**. Também funciona com o lápis ao terminar a até oito pixels do início. Linhas independentes não são agrupadas automaticamente. Use contornos simples, sem cruzar a própria linha.

Em **Editar**, arraste o ponto claro de um vértice para esticar. Arraste a alça vazada do meio para dobrar um segmento ou use Ctrl + clique para inserir um vértice em outro lugar. Em trechos muito curtos, aproxime o zoom para ver a alça central. Para mover tudo, arraste fora das alças. Ctrl + Z desfaz um gesto. Ao alterar a opção de visão de uma parede existente, use **Salvar estrutura**.

A função `stretch` em `apps/web/src/tabletop/barriers.ts` mantém as duas cópias do primeiro ponto juntas para preservar o fechamento. Em `apps/api/src/barrier-geometry.ts`, `sightBlockers` usa a área com sinal para descobrir o sentido do contorno. Um corte da borracha parcial desativa a opção nas partes abertas. Os dados ficam no JSON das paredes, sem migração.

Passaram `pnpm --filter @vtt/web test` (39 testes, incluindo círculo com tokens dentro e atrás), `pnpm --filter @vtt/web typecheck`, `pnpm build` e `pnpm --filter @vtt/api test:browser` no Chromium. O primeiro teste de arraste consultava o banco antes de terminar a atualização visual. Agora aguarda os controles ficarem disponíveis entre gestos, preservando as verificações de coordenadas, fechamento e desfazer.

### Encaixar linhas sem selecionar a parede

Antes, os pontos apareciam apenas na seleção e o editor consultava Ctrl somente ao clicar. Agora, em Linha ou Editar, o mestre vê as extremidades e os pontos centrais das paredes. Pare o cursor sobre uma parede e segure Ctrl. O círculo verde indica onde Ctrl + clique vai inserir o ponto. A tecla é acompanhada na janela para funcionar mesmo após usar a barra lateral.

Com Linha, solte Ctrl e comece ou termine o traço a até nove pixels de um ponto. O editor usa a coordenada exata mais próxima antes de aplicar o grid. Assim o encaixe permanece previsível ao mudar o zoom. Cada linha continua independente ao mover ou apagar. A borracha mantém seu comportamento próprio.

Validação de encaixe e visão automática em `fa651ee` — passaram 40 testes unitários, tipagem, builds e a suíte Chromium. O navegador verificou os pixels das extremidades e da prévia com Ctrl, as coordenadas salvas nas duas pontas e o contorno ao selecionar. A checagem da sombra leve agora desfaz a seleção antes de medir a névoa, pois a prévia deixa nítida a área visível.
