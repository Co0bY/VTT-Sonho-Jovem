# Defesa e Observação do token

Na mesa, clique com o botão direito em um token da camada ativa para abrir **Propriedades do token**. Pelo teclado, selecione o token, mantenha o foco no mapa e use **Shift + F10**. Arrastar com o botão direito movimenta a câmera.

- **Defesa** pode guardar a Classe de Armadura (CA).
- **Observação** pode guardar a Percepção passiva.

Os campos são opcionais e aceitam números inteiros, incluindo zero. Deixe um campo em branco e salve para limpar seu valor. Cada presença tem seus próprios valores no cenário. O mestre pode editar os tokens das camadas em que trabalha. Jogadores podem editar apenas os tokens que controlam na camada Geral.

O backend valida os valores e a permissão de edição no cenário ativo. O PostgreSQL guarda os dois valores em colunas que aceitam nulo, portanto tokens existentes aparecem inicialmente com os campos vazios. A consulta da mesa fornece os valores somente a quem pode editar as propriedades.

## Validação

Build, tipagem e integração da API passaram. A integração conferiu permissões, visibilidade, rejeição de frações, gravação de zero e limpeza de um dos campos.
Os 28 testes unitários e a suíte da mesa no Chromium passaram. A suíte abriu o painel por clique direito, salvou os números e confirmou que eles reapareceram ao reabrir. Também verificou que cancelar descarta alterações e que o arraste com o botão direito não abre o painel.

## Barras, auras, condições, imagem e visão

O painel separa os ajustes em abas. **Propriedades** começa com três barras de valor e máximo. É possível adicionar ou remover barras, até o total de 12 por token. Cada barra preenchida aparece acima do token. Em **Auras**, configure até duas áreas com raio na unidade do cenário, forma circular ou quadrada, cor e opacidade. **Condições** oferece pesquisa, seleção múltipla, marcadores coloridos e a opção de limpar todos. **Imagem** mostra a prévia e permite ajustar a opacidade e o espelhamento da presença atual.

Na aba **Visão e luz**, configure o alcance sob luz intensa, fraca e na escuridão. O token também pode emitir luz intensa e fraca. Os ângulos de visão e luz acompanham a rotação do token e as distâncias usam a escala do cenário. A opção **Névoa de batalha** do cenário controla a cobertura e a memória de exploração descritas abaixo.

O menu do navegador podia receber o evento após o painel já ter aberto. O mapa agora cancela o evento também nessa transição e descarta o registro do gesto ao iniciar outro clique. O arraste com o botão direito permanece como controle de câmera.

O PostgreSQL guarda as opções por presença. O servidor valida as novas propriedades e mantém a compatibilidade com clientes que enviam só Defesa e Observação. A consulta da mesa fornece as propriedades visuais necessárias para renderizar o mapa.

Para verificar, abra as propriedades por clique direito, configure uma barra e uma aura, marque uma condição e ajuste a luz. Salve e reabra o painel. Em outra sessão, use um token próprio com visão habilitada para conferir a área descoberta e a parte coberta pela névoa.

Na versão ampliada, passaram build, tipagem, 30 testes unitários, integração da API e a suíte da mesa no Chromium. A suíte conferiu o cancelamento do evento redirecionado para o diálogo, salvou as opções das cinco abas e verificou a névoa em uma segunda sessão.

### Vínculos com a ficha

Em **Propriedades**, escolha **+ Adicionar barra**. Cada lado tem seu próprio seletor. **Valor manual** abre um campo numérico. Selecionar um campo da ficha usa o valor salvo nele, inclusive quando está em outra página. Assim, por exemplo, o lado esquerdo pode ler **Vida atual** e o direito, **Vida máxima**. Ao salvar a ficha, a mesa atualiza a barra na sincronização seguinte. Se um campo vinculado ficar vazio, deixar de ser numérico ou for removido, a barra fica oculta até voltar a ter os dois valores válidos.

O vínculo funciona nos dois sentidos. Edite um número vinculado nas propriedades do token e clique em **Salvar** para atualizar o campo correspondente da ficha. Campos configurados como somente leitura continuam protegidos. O servidor entrega aos demais jogadores somente os valores exibidos na barra. Barras salvas sem vínculos continuam usando os valores manuais.

A suíte da mesa no Chromium adicionou uma quarta barra, ligou seus dois lados a campos diferentes e verificou a atualização de 15/25 para 19/36 após salvar os novos valores da ficha. Também foram conferidos valores manuais, vínculos entre páginas e a ocultação quando um campo referenciado fica indisponível. Build, tipagem, os 30 testes unitários e a integração da API passaram.

### Estado para novos mapas

Marque **Salvar estado para novos mapas** antes de salvar as propriedades. O personagem passa a usar essa configuração quando for colocado novamente, inclusive em outro cenário. O estado guarda barras e seus vínculos, visão, luz, auras, condições, imagem, Defesa e Observação. Novas presenças recebem uma cópia da configuração, com coordenadas e tamanho calculados pelo cenário de destino. Vínculos continuam apontando para os campos da ficha e leem seus valores atuais.

A API grava o token e os campos vinculados na mesma transação. Quando a opção de estado é marcada, o padrão do personagem é gravado nessa transação. O teste de integração criou outro cenário e confirmou que a nova presença recebeu a barra e a visão salvas. Build e checagem de tipos passaram.

No Chromium, a edição direta no token mudou a barra de 15/25 para 19/36, persistiu os dois valores na ficha e guardou os vínculos e o alcance de visão no estado do personagem. Os 30 testes unitários também passaram.

## CA na ficha e no mapa

Na edição do personagem, a aba **Propriedades do token** usa o mesmo editor do mapa. A ficha guarda o padrão para novas presenças. Alterar a CA ou sua privacidade pela ficha também atualiza esses dois dados nas presenças existentes. Os demais ajustes locais, como barras e condições, ficam preservados.

O escudo mostra a classe de armadura no canto inferior direito. Zero é um valor válido e o campo vazio remove o escudo. **Visível somente ao mestre** inclui o dono do token. A opção começa marcada para preservar a privacidade dos dados antigos. A API omite o padrão da ficha para leitores e devolve CA nula quando o jogador não tem acesso.

### Validação da CA

Passaram o build da API e da web, `pnpm --filter @vtt/web typecheck`, os 30 testes de `pnpm --filter @vtt/web test` e as suítes de personagens e da mesa no Chromium. A integração verificou acesso do dono e do mestre, sigilo para leitores da ficha, CA pública igual a zero e rejeição de privacidade enviada como texto. O Chromium criou o personagem com CA 14 na ficha e confirmou o valor no editor da presença. No primeiro teste o escudo cobriu um ponto transparente do PNG em zoom distante. Ajustamos sua escala e posição e repetimos a suíte com sucesso.

O escudo foi ampliado em 15% e movido para a direita. A checagem de tipos e o teste focado no Chromium passaram. O teste procura o contorno dourado no canto inferior direito e confere a transparência do PNG e a cor do nome.

## Observação e vínculos da ficha

O olho fica à esquerda do escudo e mostra a Observação ao mestre e ao dono. Nos dois editores, selecione um campo da ficha em Defesa (CA) ou Observação. O vínculo guarda o identificador do campo, permitindo alterar seu rótulo. A mesa lê o valor ao consultar a ficha. Um campo removido, vazio ou sem inteiro válido oculta o marcador. Para desvincular, escolha **Valor manual**.

Ao salvar a ficha, mudanças na Observação e nos vínculos também chegam às presenças existentes. No editor do mapa, editar um valor vinculado grava o campo da ficha se ele permitir escrita. Na aba integrada, edite o valor na própria ficha. A privacidade dos marcadores não muda as permissões do campo original de uma ficha compartilhada.

Passaram os builds, a tipagem, os 30 testes unitários, a integração de personagens e a suíte da mesa no Chromium. A integração conferiu zero, remoção dos vínculos e ocultação dos identificadores para leitores. O Chromium conferiu o contorno do olho e a atualização nos dois sentidos. Nos testes corrigimos um parâmetro SQL excedente e a prévia de controles ligados ao mesmo campo. A leitura direta do rascunho permite que o Vue acompanhe a primeira edição.

## Indicadores com zoom distante

Em `TabletopBoard.vue`, o tamanho projetado em pixels determina a posição. Abaixo de 56 px, o olho e o escudo ficam centralizados entre a imagem e o nome. Se houver apenas um, ele fica no centro. O tamanho mínimo dos ícones caiu cerca de 17%. A altura reservada para o nome é arredondada para cima para evitar perda de nitidez por deslocamento fracionário. Em tokens maiores os ícones continuam no canto inferior direito.

Passaram a tipagem, o build web, os 30 testes unitários e a suíte completa da mesa no Chromium. A verificação por pixels cobre o escudo sozinho, os dois indicadores abaixo da imagem e a cor do nome na linha seguinte.

## Névoa de batalha e visão selecionada

O mestre pode ativar a névoa por cenário. A memória pertence ao jogador e ao cenário. A visão atual combina os tokens controlados na camada Geral. O mestre mantém o mapa inteiro com escurecimento leve e pode destacar a visão de um token selecionado. A API registra posições confirmadas, sem revelar terreno durante uma prévia de arraste.

### Como usar

1. Em **Cenários**, crie ou edite o cenário, marque **Névoa de batalha** e salve. Ela começa desligada para cenários antigos e novos.
2. Coloque um token na camada Geral e atribua o controle ao jogador. Em **Visão e luz**, marque **Possui visão** e configure alcances e ângulo. No modo **Escuridão**, áreas sem fontes de luz usam o alcance **Na escuridão**. O token sempre revela meio quadrado de raio na origem.
3. Selecione o token como mestre. O contorno verde-água da área efetiva aparece automaticamente e some ao desfazer a seleção. A opção Possui visão continua nas propriedades do token. A prévia acompanha a rotação e o arraste. Ela não grava exploração para os jogadores.
4. Entre como jogador. A região desconhecida fica preta, a explorada recebe preto com 58% de opacidade e a visão atual fica livre. O mestre recebe apenas 20% de sombra. Desligar a névoa preserva o histórico.

### Decisões e limites

A função compartilhada em `apps/api/src/token-vision.ts` calcula os setores de visão e luz. A API filtra tokens pelo centro antes de montar a resposta. O fundo continua sendo carregado pelo navegador, portanto a cobertura visual não protege o arquivo do mapa contra acesso direto. Use a camada Mestre para conteúdo secreto. Paredes e portas opacas interrompem a visão e a luz. Consulte [Paredes, portas e janelas](45-paredes-portas-e-janelas.md).

A tabela `tabletop_exploration` usa uma máscara por jogador e cenário. Cada bit indica se uma pequena região já foi observada. O maior lado tem até 1024 amostras. O histórico considera posições recebidas nas consultas da mesa, sem interpolar trajetos. A mudança das dimensões do mapa reinicia a máscara na próxima consulta. A visão atual é desenhada com arcos, sem a limitação de resolução da memória.

### Validações da névoa

Passaram os builds da API e da web, a tipagem e os 31 testes unitários. A integração de cenários (`pnpm --filter @vtt/api test:scenes`) confirmou permissões, mapa sem exploradores, remoção de tokens fora de alcance e preservação do histórico após remover o explorador. A suíte completa do Chromium (`pnpm --filter @vtt/api test:browser`) usou duas sessões, verificou o contorno por pixels, desligou o destaque, ativou a névoa pelo editor e mediu as três opacidades do jogador e a sombra do mestre. Após mover o token, recarregou a página e confirmou a memória. O teste passou a interceptar apenas a rota HTTP da API porque o filtro antigo também capturava o módulo compartilhado de visão servido pelo Vite.

## Iluminação ambiente do cenário

Em **Cenários**, ao criar ou editar um mapa, selecione **Iluminação ambiente**. A explicação abaixo das três opções acompanha a seleção. Ative **Névoa de batalha** para limitar o mapa dos jogadores. Com a névoa desligada, o mestre ainda pode conferir os alcances selecionando o token.

| Ambiente | Alcance do token | Efeito das fontes locais |
| --- | --- | --- |
| Luz plena | Sob luz intensa | A luz mais fraca não reduz a iluminação. |
| Luz baixa | Sob luz fraca | Áreas de luz intensa usam o alcance de luz plena. |
| Escuridão | Na escuridão | Cada área iluminada usa o alcance de luz fraca ou intensa. |

Por exemplo, um token com alcances de 18 m, 9 m e 3 m enxerga até 9 m em luz baixa. Uma tocha intensa a 12 m permite ver a região iluminada por ela dentro dos 18 m. O trecho de luz baixa além dos 9 m permanece fora de visão.

A coluna `ambient_light` começa com escuridão para os mapas anteriores e luz plena para novos cenários. O servidor escolhe um único alcance por ponto. O Canvas usa a mesma prioridade para o contorno do mestre e a névoa. Alterar a luz preserva o histórico de exploração.

Passaram os dois builds, a tipagem, os 32 testes unitários, a integração de cenários e a suíte completa no Chromium. Os testes verificaram a prioridade das fontes, o alcance exclusivo por ambiente, a rejeição de opções inválidas e a persistência ao reabrir o editor. O navegador também conferiu as explicações das três opções.
