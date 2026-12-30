# Escadas entre andares

## Como usar

Na camada Fundo, abra o andar inferior de um cenário com grade quadrada. Ative **Escada** e clique em uma célula completa. A seta indica o andar de destino. Para excluir a ligação, clique na escada com a ferramenta ativa em qualquer das pontas. Clique em **Escada** outra vez para sair da ferramenta.

Na camada Geral, coloque o centro do token sobre a escada. Use **Subir** ou **Descer** para conferir o outro andar. Se houver vários tokens, selecione o que deseja mover. O seletor de andar continua funcionando. Saia da célula por arraste ou pelas setas no piso desejado. Para verificar a perda de visão, habilite a névoa e faça o teste com um único token de jogador. A memória de exploração permanece. Um piso transparente ainda pode mostrar conteúdo de baixo conforme as regras de visão.

## Decisões

Cada escada liga dois andares consecutivos na mesma coluna e linha. O andar de cima é criado se necessário, até o décimo. Cada célula aceita uma ligação por andar. A chave primária de tabletop_stairs impede sobreposição. Uma única instrução SQL insere os dois sentidos, evitando criar uma ponta isolada em caso de conflito. A posição acompanha o índice da célula quando muda o tamanho da grade.

A API associa o token da camada Geral à segunda ponta durante a consulta. Assim existe um único ID e uma única ficha. Cada piso calcula sua própria visão, iluminação, névoa e paredes. Trocar a vista preserva a posição. Ao mover, a API verifica o controle, as barreiras do andar exibido e a ligação antes de gravar posição e andar juntos. Remover a escada mantém o token no último piso gravado.

## Validação

- `pnpm --filter @vtt/api test:scenes` cobre criação exclusiva pelo mestre, conflito, remoção, visão com névoa, movimento nos dois sentidos e tentativa de mover remotamente.
- Em `apps/api`, depois do build, `node --env-file=../../.env test/tabletop-browser.cjs --floors` usa duas sessões Chromium com dados temporários. Verifica a ferramenta, os atalhos, arraste, teclado, transparência e paredes. A volta aguarda a atualização da tela antes da próxima ação.
- Em `apps/web`, execute `pnpm test`, `pnpm typecheck` e `pnpm build`. O teste de geometria verifica as bordas da célula sem encaixe.

Resultado local em 30/12/2026 — passaram os 44 testes web, a checagem de tipos, os builds, a integração de cenários e o teste focado de andares no Chromium. As bibliotecas ausentes do navegador foram extraídas temporariamente em /tmp/vttbrowser e carregadas via LD_LIBRARY_PATH.
