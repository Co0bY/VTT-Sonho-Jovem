# Ping no mapa

Na ferramenta Selecionar, mantenha o botão esquerdo ou o toque parado por meio segundo sobre um espaço vazio do mapa. Um pulso temporário indica a posição para os participantes do cenário ativo. A cor vem da preferência pessoal da régua. O ping não move a câmera dos outros participantes nem altera a exploração da névoa.

## Como funciona

Em `TabletopBoard.vue`, o temporizador começa no gesto de navegação da ferramenta Selecionar, depois de verificar os tokens e os elementos interativos. Soltar antes de 500 ms, mover cinco pixels, trocar de ferramenta, pressionar Esc ou perder o foco cancela a espera. O marcador usa coordenadas do cenário para acompanhar a câmera e mantém o tamanho visual com o zoom. Quem prefere movimento reduzido recebe um círculo sem ondas.

Em `map-pings.ts`, a API usa o cenário ativo e a cor da sessão autenticada. Mantém em memória o ping mais recente por conta e cenário por quatro segundos. O remetente recebe o resultado da requisição e os demais participantes recebem o ping na atualização normal da mesa, em geral em até dois segundos. A animação dura até 2,6 segundos. Não há histórico. O servidor atual usa uma instância de API. Para várias instâncias, seria preciso compartilhar esses eventos entre elas.

## Verificação

Passaram os 43 testes unitários, a checagem de tipos e os builds. A integração de cenários conferiu permissões, coordenadas, cor da conta, isolamento de mesas e substituição do último ping.

Passou a suíte de navegador em Chromium com duas sessões. Clique curto e arraste não sinalizaram o mapa. Uma pressão longa marcou o ponto esperado, exibiu a mesma cor para jogador e mestre e expirou automaticamente.
