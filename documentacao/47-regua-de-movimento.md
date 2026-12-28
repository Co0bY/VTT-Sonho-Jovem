# Régua de movimento

O objetivo é conferir o deslocamento antes de soltar o token. A prévia usa o centro original e o destino permitido pelo tabuleiro. Ela mede a distância direta entre esses pontos, sem acumular desvios do mouse. É local e não envia posições intermediárias ao servidor.

## Uso e decisões

Selecione a ferramenta de movimento e arraste um token que você controla. Quando ele mudar de posição, uma linha dourada liga a origem ao destino e o rótulo mostra a medida na unidade do cenário. Solte para confirmar ou use Esc para cancelar. O mestre tem a mesma prévia ao mover um token.

Em `TabletopBoard.vue` o arraste já calcula o destino permitido pelo encaixe e pela colisão. A régua acompanha esse destino, mesmo quando o ponteiro passa por uma parede. A perda da captura do ponteiro, o cancelamento ou a perda de foco retiram a prévia.

Em `geometry.ts`, `movementRuler` reutiliza a medição da régua manual. Uma diagonal no quadrado vale um passo. No hexágono, interpolamos uma posição por passo e procuramos o centro mais próximo, respeitando o deslocamento das fileiras. Com encaixe desligado, medimos em linha reta. Sem grid, omitimos as células. A origem também recebe destaque, mas não entra na contagem.

`MovementRuler.vue` desenha o trajeto em SVG sobre a névoa, sem revelar o conteúdo do mapa. O destaque não recebe cliques. A câmera transforma as coordenadas do mapa em posições na tela e o texto permanece legível com zoom.

## Verificação

Passaram os 43 testes de `pnpm --filter @vtt/web test`, incluindo os passos em quadrados, a vizinhança dos hexágonos e a distância livre. Passaram também `pnpm --filter @vtt/web typecheck` e `pnpm build`.

Passou `pnpm --filter @vtt/api test:browser` no Chromium. O jogador arrastou em linha reta e na diagonal. O teste contou as células, conferiu o texto da distância e a ausência da régua na sessão do mestre. Confirmou o cancelamento por Esc sem movimento e a remoção da prévia ao soltar.

## Cor pessoal da régua

Selecione Medir distância e clique na amostra abaixo do botão. Confirmar a cor salva a preferência na conta. A mesma cor vale na régua manual, no arraste e nas células destacadas, inclusive em outras mesas. O seletor desaparece ao trocar de ferramenta. O fundo da medida mantém contraste para cores claras e escuras.

O servidor usa o ID da sessão para atualizar apenas a coluna `users.ruler_color`. Contas novas e existentes começam com o dourado da régua. A lista de participantes não recebe a preferência.

Validação da cor pessoal — passaram 43 testes unitários, tipagem, builds e integração de cenários. A API recusou formatos inválidos e preservou a preferência de outra conta. O Chromium conferiu a posição do seletor, a cor da linha por pixels, o destaque durante o arraste e a preferência após recarregar.
