# Guarda-roupa do token

Em Propriedades do token → Imagem, o mestre ou controlador pode guardar até nove alternativas além da imagem principal. A imagem do token já pertence ao personagem. Por isso, a troca é imediata e vale em todos os mapas. Cada presença conserva posição, tamanho e propriedades próprias. O retrato de aparência continua independente.

A coluna adicional `tabletop_characters.wardrobe` começa vazia. Ela guarda nomes de arquivos, não cópias das imagens. A imagem **Principal** fica sempre na primeira posição. **Em uso** indica a escolhida no mapa. A coluna `wardrobe_index` registra em que posição reinserir a imagem ativa ao exibir a galeria. Assim, trocar de imagem preserva a ordem sem duplicar arquivos.

Para personagens anteriores à mudança, a imagem em uso se torna a principal porque não havia registro da ordem original. Se só havia imagens guardadas, a primeira passa a ser usada. Sem nenhuma imagem, o primeiro envio cria a principal.

## Como usar e verificar

1. Clique com o botão direito no token ou abra a ficha de um personagem salvo e escolha **Propriedades do token → Imagem**. Salve antes se houver uma alteração pendente da imagem principal no cartão.
2. Use **Adicionar imagem** para enviar um PNG, JPEG ou WebP de até 10 MB por vez. Selecione uma miniatura e use **Definir imagem**. Confira a prévia e depois o mapa.
3. Escolha a primeira miniatura e confira que **Excluir** não aparece. **Substituir** nessa posição ativa a nova principal na prévia e em todos os mapas, mesmo se uma alternativa estava em uso. A API também impede a exclusão pela ficha.
4. **Excluir** pede confirmação nas alternativas. Se excluir a que estiver em uso, a principal volta ao mapa. Cancelar as outras propriedades do token não desfaz o guarda-roupa.

## Implementação

O componente `TokenWardrobe.vue` é compartilhado pelos dois editores. A rota de alteração em `app.module.ts` chama `Characters.changeWardrobe`. O servidor valida a permissão e usa o armazenamento existente. Antes de gravar, compara o controlador, a imagem ativa e a lista com os dados lidos. Essa comparação evita perder mudanças simultâneas. Uma falha de gravação limpa o upload novo. A substituição ou exclusão limpa o arquivo anterior depois de atualizar o banco. A leitura de uma ficha compartilhada não dá acesso à galeria.

## Validações

Passaram `pnpm --filter @vtt/web test` (40 testes), `pnpm --filter @vtt/web typecheck`, `pnpm build` e `pnpm --filter @vtt/api test:characters`. A integração cobre permissões, o limite, a troca com e sem imagem inicial, múltiplas presenças e a remoção de arquivos. No primeiro teste de privacidade o personagem já tinha imagem. Ajustamos a verificação para conferir sua preservação e criamos outro caso sem imagem inicial.

O processo local em modo de desenvolvimento continuou servindo uma versão anterior da API após uma compilação intermediária. Reiniciamos o serviço e confirmamos o registro da rota e a saúde do banco em localhost.

Passou também `pnpm --filter @vtt/api test:browser` no Chromium. O fluxo abriu o editor pelo mapa, enviou uma alternativa, ativou e restaurou a imagem, substituiu o arquivo e confirmou a exclusão sem perder outras propriedades em edição.

O campo de arquivo saiu do painel. Adicionar imagem e Substituir abrem o seletor do sistema diretamente. O teste focado no Chromium confirmou a ausência do campo e exercitou ambos os botões, a troca e a exclusão. Tipagem e builds passaram.

Após fixar a principal, a integração conferiu a proteção contra exclusão, a ordem e a substituição com uma alternativa ativa. O Chromium verificou o primeiro botão sem Excluir, a atualização da prévia e a persistência da nova principal em outro cenário. As duas suítes passaram, assim como os builds, a tipagem e os 40 testes unitários.
