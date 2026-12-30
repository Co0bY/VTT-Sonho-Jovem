# Criação e exclusão de andares

Esta entrega substitui a lista fixa dos registros 49 e 50. O cenário começa no andar 1. Na camada **Fundo**, o mestre usa **Criar andar** para abrir um piso vazio acima do maior número existente. O seletor mostra os pisos criados e identifica os vazios. Na camada Geral, jogadores continuam vendo somente andares com conteúdo permitido.

## Exclusão

Selecione um piso superior e clique em **Excluir andar**. Cancelar mantém tudo como estava. Confirmar exclui o fundo, objetos, paredes, exploração, tokens armazenados nesse piso e escadas conectadas. As fichas permanecem. O andar 1 representa o cenário e não pode ser excluído separadamente. Os pisos restantes conservam a numeração. Para recriar uma altura intermediária, marque uma escada no andar imediatamente inferior.

## Implementação

O PostgreSQL passou de smallint com restrição de dez pisos para integer positivo em cenários e preferências. A migração transacional preserva os registros existentes. O limite técnico do tipo inteiro continua valendo. Muitas camadas ocupadas podem aumentar o custo de renderização.

Criar e selecionar são operações separadas na API. Uma seleção antiga não recria um piso excluído. A criação bloqueia a linha do cenário enquanto calcula o próximo número e salva a preferência, para duas abas não atribuírem o mesmo número. Na exclusão, a API confere o ID exibido e a permissão de mestre. As chaves estrangeiras removem os itens dependentes na mesma transação. A limpeza dos arquivos ocorre após a confirmação no banco.

## Como verificar

- Na raiz, execute `pnpm --filter @vtt/api test:scenes`. A integração cria pisos simultaneamente, chega ao 11º, conecta o 12º por escada e exclui o 11º. Verifica acesso de jogador, preferência, remoção do arquivo e do token, preservação da ficha e proteção da base.
- Em `apps/api`, após compilar, execute `node --env-file=../../.env test/tabletop-browser.cjs --floors` com as dependências do Chromium. O teste usa duas sessões, cria andares, cancela e confirma a exclusão e verifica a navegação e as escadas.
- Em `apps/web`, execute `pnpm test`, `pnpm typecheck` e `pnpm build`.

Em 30/12/2026 passaram a migração local, a integração de cenários, o teste focado em Chromium, os 44 testes web, a checagem de tipos e os builds da API e da web.
