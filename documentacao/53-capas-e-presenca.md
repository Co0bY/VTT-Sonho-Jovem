# Capas e presença na página inicial

Em **Minhas mesas**, use **Capa** ou **Ver detalhes**. A imagem do mestre serve como padrão do grupo e cada jogador pode personalizar seu próprio cartão. Restaurar a capa remove a substituição pessoal. A alteração não afeta o mapa. As imagens passam pela validação de formato, tamanho e dimensões do serviço de armazenamento. A API verifica a participação antes da leitura e só permite a capa do mestre ou a própria.

O grupo é formado pelo mestre e pelos jogadores inscritos. Uma sessão indica presença apenas na campanha aberta na mesa. A consulta periódica da mesa renova a presença a cada oito segundos, com tolerância de 30 segundos para desconexões. Encerrar a sessão remove a presença correspondente. Os detalhes consultam o grupo a cada cinco segundos enquanto o diálogo estiver aberto. A aba Grupo também exibe o status.

Em 30/12/2026 passaram a checagem de tipos web e `pnpm --filter @vtt/api test:scenes`, incluindo acesso negado, capas individuais, restauração, presença e expiração. No Chromium, após o build da API, `node --env-file=../../.env test/tabletop-browser.cjs --dashboard` em apps/api verificou duas sessões, os estados online e offline e a persistência após recarregar.
