# Lançador de dados na barra lateral

## Uso

Na barra esquerda da mesa, clique no ícone de D20. O nome do dado lança uma unidade. Os números ao lado lançam de duas a seis. A grade oferece D4, D6, D8, D10, D12, D20, D100 e Fudge. Clique fora ou pressione Escape para fechar. Os atalhos rápidos do chat continuam disponíveis.

Escolha o destino antes da rolagem. **Todos** envia à mesa, **GM** inclui quem lançou e o mestre, e **Secreto** mantém o resultado somente para quem lançou. Essas definições foram adotadas para os três rótulos da referência. O painel mostra o alcance atual e identifica o destino do último resultado.

**Avançado** aceita de 1 a 50 dados, de 2 a 1000 faces e modificador inteiro de -9999 a 9999. A ordenação crescente usa o sufixo `s`. Os botões de explosão são exclusivos entre si e podem ser desativados com outro clique.

| Opção | Regra para uma sequência de 6, 6 e 3 em 1d6 |
| --- | --- |
| ! | Mostra 6, 6 e 3 separadamente. Cada máximo gera outro lançamento. |
| !! | Agrupa a sequência em um único resultado de 15. |
| !p | Subtrai um dos lançamentos extras e mostra 6, 5 e 2. A face original determina se a cadeia continua. |

Fudge usa três valores equiprováveis, −1, 0 e +1, sem explosão. As animações usam faces de um cubo com símbolos. O servidor rejeita uma sequência que ultrapasse 200 resultados físicos. Exemplos de chat são `/roll 4dF`, `/roll 2d6!!+3` e `/roll 3d20s`. A visibilidade escolhida no lançador se aplica aos envios dele. Comandos digitados no chat seguem públicos.

## Implementação e testes

O navegador envia a expressão e o destino. A API calcula os valores, grava a audiência na mensagem e filtra as consultas antes de paginar. Mensagens antigas continuam públicas. Esse filtro também protege as animações e o áudio, pois os outros clientes não recebem os resultados restritos. A privacidade é entre participantes da interface. O histórico permanece armazenado no servidor.

Em 30/12/2026 passaram os comandos abaixo no WSL.

- `pnpm --filter @vtt/api test:scenes` verifica visibilidade na carga inicial, nas atualizações e no histórico, além de rejeitar destinos inválidos.
- `node --test apps/api/test/dice-launcher.cjs` após o build verifica as regras com sequências determinísticas.
- `pnpm --filter @vtt/api test:integration` verifica autenticação, mesa e rolagens do chat.
- Em apps/web, `pnpm test` (45 testes), `pnpm typecheck` e `pnpm build`.
- Em apps/api, `node --env-file=../../.env test/tabletop-browser.cjs --launcher` verifica as 48 opções rápidas, visibilidade, rolagem avançada e celular. Na primeira revisão visual a área avançada deixava o último resultado parcialmente fora da tela. Agora o painel rola até o total e o teste verifica sua posição em 360 × 640.
- A suíte completa do navegador passou. Foi necessário aguardar as consultas pendentes da mesa antes de fechar o contexto do Chromium para que o processo também encerrasse corretamente.
