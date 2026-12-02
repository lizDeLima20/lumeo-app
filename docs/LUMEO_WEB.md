# Lumeo Web: implementação

Registro do que foi implementado, etapa por etapa, seguindo [LUMEO_WEB_PLAN.md](LUMEO_WEB_PLAN.md) e [STUDIO_COMMUNITY_SPEC.md](STUDIO_COMMUNITY_SPEC.md).

**Commits de segurança:**
- `0562bb96ae9d7f6ab0155d080a47d2b5140c664a`: antes da Comunidade.
- `af5e35ebcdcb13e745346fb064fed30a046dc85a`: antes do Lumeo Web.

Nada foi publicado, migrado em produção ou enviado (push).

---

## Etapa 1: login unificado (Firebase) e servidor pelo navegador

**Ideia:** o site é o mesmo código do Android. Com o login Firebase também na web, o site entra no **mesmo fluxo de conta pessoal** do Android, com o mesmo UID: biblioteca por conta, Drive, Estúdio e Comunidade.

### Como ligar (por build; sem a chave, o site continua exatamente como antes)

| Variável (`.env.local`; só valores públicos) | Para quê |
|---|---|
| `VITE_LUMEO_WEB_ACCOUNT=firebase` | Liga o login unificado no site |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` | Configuração web do **mesmo projeto Firebase** do Android (`lumeo-leitor`). São identificadores públicos, não segredos. |
| `VITE_LUMEO_SERVER_URL` (opcional) | Endereço das Edge Functions; o padrão é o mesmo do build Android |
| `VITE_GOOGLE_DRIVE_PUBLIC_API_KEY` | **Chave do navegador**, restrita por domínio e só à Drive API. A atual é restrita ao app Android. |

O `.gitignore` atual ignora `.env*`, inclusive `.env.example`; a lista acima é a referência.

### O que foi feito

| Peça | Arquivo | O que faz |
|---|---|---|
| Conta web | `src/services/WebFirebaseAccount.ts` | Firebase Auth com Google (*popup*, com *redirect* se o popup for bloqueado); sessão persistente; token de ID para o servidor. O SDK (**só `@firebase/app` e `@firebase/auth`**, versões fixas) é carregado sob demanda: pedaço próprio de cerca de 132 KB. |
| Conta única | `src/services/FirebaseAccount.ts` | `native` (Android, como antes) ou `web`; `required` = um dos dois. O fluxo do Android não mudou. |
| Servidor pelo navegador | `src/platform/LumeoServerHttp.ts` | O papel do `LumeoServer.java`: POST com o token Firebase, sem cookies, tempo limite de 15 s, renovação do token uma vez, mesmos nomes de erro. |
| Comunidade no site | `src/community/CommunityApi.ts` | Base `ServerCommunityApi` com dois transportes: `NativeCommunityApi` (plugin) e `HttpCommunityApi` (HTTPS). Mesmas rotas e respostas. |
| App | `src/core/App.ts` | `personal = personalAndroid \|\| FirebaseAccount.web`: Explorar pelo Drive pessoal, configurações por conta, guarda de rotas e cabeçalho. **Continuam só no Android:** importação nativa, anúncios e Play Billing. O OneDrive continua só no site. Sair da conta: no Android fecha o app; no site, a chamada nativa falha em silêncio e a página recarrega no login (mesmo código). |
| CSP | `vercel.json` | `identitytoolkit`/`securetoken.googleapis.com` em `connect-src`; `*.firebaseapp.com` em `frame-src`. |

### Dependências
- `@firebase/app@0.16.7` e `@firebase/auth@1.13.11`, os mesmos módulos do `firebase@13.4.0`.
- O pacote completo `firebase` foi **descartado**: traz Firestore e gRPC, com 4 vulnerabilidades altas no `npm audit`. Com os dois módulos o resultado é **0 vulnerabilidades**.

### Testes
- Regressão completa: 1818 de 1821 na primeira rodada. Duas falhas novas em testes que protegem o Android (texto exato de `closeApp` e da condição de exclusão de conta) foram corrigidas, voltando ao código original. A terceira é a do catálogo, que já existia.
- `tests/WebAccount.test.ts`:
  - cliente HTTP (token, sem cookies, renovação, erros, sem login, caminho inválido);
  - configuração por build (desligada ou incompleta = nada muda);
  - fluxo web completo com SDK simulado;
  - carregamento sob demanda e versões fixas;
  - Comunidade por HTTP e o "em breve" quando a função não existe (o 404 real do Supabase);
  - o que continua só no Android.
- Build web: o Firebase fica num pedaço separado, sem entrar na abertura do app.

### Pendências da etapa
- **Usuários antigos do site** (Supabase Auth, licenças): vínculo com o UID Firebase e preservação dos direitos. Etapa 2.
- **Exclusão de conta dentro do site**: o painel das Configurações aparece (mesma condição do Android, protegida por teste), mas o pedido usa o plugin nativo e no site responde "indisponível". Falta o caminho HTTP com reconfirmação do Google. Enquanto isso, a página pública `/excluir-conta` atende.
- **Configuração no console** (sua autorização): app web no Firebase, domínios autorizados, chave do navegador para o Drive.

---

## Etapa 2: licenças antigas, sincronização da biblioteca e Premium no site

### Licenças antigas do site, preservadas no login unificado
- **Script manual, não aplicado:** `supabase/manual/legacy_web_licenses_to_premium.sql`. Desfazer: `legacy_web_licenses_rollback.sql`.
- **Como funciona:** cada licença **ativa** do site antigo (`public.licenses`, com e-mail confirmado em `auth.users`) entra em `premium.hotmart_buyers` com uma chave própria (`legacy-web-license:<id>`). O Premium já reconhece compradores por hash do **e-mail verificado** (`premiumService.hotmart()`).
- **Resultado:** a mesma pessoa, entrando pelo Firebase com o mesmo e-mail verificado, tem Premium no Android e no site.
- **Nenhuma linha do código do Premium ou do Android mudou.** As compras Hotmart reais são preservadas; rodar de novo não duplica; o desfazer remove só o que o script pôs.

### Sincronização da biblioteca (somente metadados)

| Peça | Arquivo |
|---|---|
| Migração (**não aplicada**): schema privado `library`, RLS sem políticas, um item por coisa sincronizada, contador de mudanças, limite por minuto | `supabase/migrations/202612010001_library_sync.sql` (+ `manual/library_sync_rollback.sql`) |
| Serviço e Edge Function `library` (**não publicada**): `/pull`, `/push`, `/claim-legacy` | `supabase/functions/_shared/librarySyncService.ts`, `supabase/functions/library/index.ts` |
| Exclusão de conta: segundo laço protegido por `to_regclass` (o laço existente não mudou) apaga a biblioteca sincronizada e a Comunidade **só onde as migrações existirem** | `supabase/functions/_shared/accountService.ts` (`ACCOUNT_DATA_ERASES`) |
| Motor de sincronização (testável, sem IndexedDB nem rede) | `src/sync/LibrarySyncEngine.ts` |
| Leitura e escrita nos stores da conta (os mesmos dos repositórios) | `src/sync/IndexedDbLibraryStore.ts` |
| Transportes: plugin nativo `LumeoSync` (Android) e HTTP (site) | `src/sync/SyncTransports.ts`, `LumeoSyncPlugin.java` |

**O que sincroniza:** cartões dos livros, estantes, progresso, marcadores, grifos, anotações, avaliações, fontes do Google Drive e preferências dos leitores.

**O que nunca sincroniza:**
- o arquivo do livro;
- capas embutidas (`data:`/`blob:`);
- campos que só valem no aparelho com o arquivo (disponibilidade, conversão, capacidade de texto);
- tokens.

**Regras:**
- **A última edição vence**, por item; uma exclusão vence o empate. O relógio do aparelho é limitado a 1 dia à frente, senão um relógio adiantado venceria sempre.
- **Livro vindo de outro aparelho** entra como "arquivo ausente" (`MISSING_FILE`/`REMOTE_ONLY`), estado que a biblioteca e os leitores já tratam. Pode ser baixado de novo da origem.
- **Livro apagado em outro aparelho, mas com arquivo neste:** fica aqui e não é reenviado. A sincronização nunca apaga um arquivo.
- **Fontes do Drive:** viajam como links e passam para o "balde" da conta no aparelho de destino. O limite de links continua sendo do servidor, por conta (sem mudança).
- **Biblioteca do site antigo:** copiada **uma vez** para a conta com o mesmo e-mail verificado (`/claim-legacy`), sem o id do usuário antigo.
- **No app:** começa 4 s depois de abrir, repete a cada 10 min e ao voltar ao app; nunca recarrega a estante com um leitor aberto. **Sem o servidor publicado, faz uma única chamada que falha e para em silêncio**: a biblioteca fica no aparelho, como hoje.

### Premium no site
- **Arquivo:** `src/monetization/WebPremiumBilling.ts`.
- **Só consulta** `/premium/entitlement` (a mesma do Android) e guarda a última resposta por conta, para mostrar o status sem rede.
- **O site não vende nada:** sem produtos, sem compra, sem link para comprar fora. Regras do Android e da Play inalteradas.

### Testes
- `tests/LegacyWebLicenses.test.ts`: script em **Postgres real** (PGlite) com a migração do Premium. Cobre a licença ativa e o e-mail verificado (vira Premium); licença inativa, e-mail não confirmado ou não verificado (não vira); idempotência; compra Hotmart real preservada; desfazer.
- `tests/LibrarySyncBackend.test.ts` (Postgres real): envio e recebimento por cursor, isolamento por conta, "última edição vence", exclusão vence empate, relógio adiantado limitado, tipos e tamanhos recusados, limite por minuto, paginação, cópia única do site antigo só com e-mail verificado, exclusão de conta ligada, RLS.
- `tests/LibrarySyncClient.test.ts`: dois aparelhos convergem por um servidor com as mesmas regras, sem vai e volta; livro com arquivo nunca apagado; lotes; hash estável; adaptador sobre IndexedDB (`fake-indexeddb`); Premium do site.
- `LumeoSyncPluginTest.java`: só as rotas `/library/*` chegam ao servidor.
- **Desempenho:** 20 mil itens comparados e preparados em cerca de 250 ms (nova rodada: cerca de 180 ms).

### Pendências da etapa (precisam da sua autorização)
1. Aplicar `202612010001_library_sync.sql` e publicar a função `library`.
2. Rodar o script das licenças antigas (antes, conferir quantas licenças ativas existem).
3. Publicar a função `account` com o novo laço de exclusão (só depois das migrações).

---

## Etapa 3: "Lumeo — Meu Feed" no Drive e várias contas do Drive

### O que foi feito

| Peça | Arquivo | O que faz |
|---|---|---|
| Escolha de conta no Android | `GoogleDriveAuthorizationPlugin.java` | `authorize` aceita `account` (aquela conta) ou `chooseAccount` (seletor do Google); novos `revoke` (desconectar) e `clearToken` (token recusado). **Sem os parâmetros novos o pedido é o mesmo de antes** (teste garante). |
| Ponte nativa | `src/services/NativeGoogleDriveAuthorization.ts` | Opções novas; uso antigo inalterado. |
| Tokens por conta (Android e site) | `src/drive/DriveAccounts.ts` | `NativeDriveTokenSource` (Google Play services) e `WebDriveTokenSource` (Google Identity Services com `hint` da conta e `select_account`). **Só `drive.file`.** |
| Contas conectadas | `DriveConnectionStore` (no aparelho, `lumeo:<conta>:drive`) | E-mail, `permissionId`, pasta raiz, conta padrão, status (`ok`/`reauthorize`/`full`) e espaço. Nada disso vai ao servidor. |
| Espaço de trabalho no Drive | `src/drive/AuthorDriveWorkspace.ts` | Ver detalhes abaixo. |
| Serviço de contas | `src/drive/DriveConnectionService.ts` | Conectar outra conta (seletor), espaço e status, conta padrão, desconectar (revoga no Google; os arquivos ficam no Drive). |
| Publicação e perfil | `src/community/AuthorDrive.ts`, `PublishDialog.ts`, `AuthorProfileDialog.ts` | Obras e capas em **Meus Livros/Minhas HQs**; foto do autor na raiz. Republicar **substitui o mesmo arquivo**; link colado à mão (não criado pelo Lumeo) vira arquivo novo. |
| Painel "Armazenamento no Google Drive" | `src/views/community/DriveAccountsPanel.ts` (em Minhas obras) | Contas, barra de espaço, padrão, reconectar, desconectar, conectar outra. 4 idiomas. |

**Detalhes do `AuthorDriveWorkspace`:**
- Estrutura **Lumeo — Meu Feed / Meus Livros / Minhas HQs / Projetos privados**, achada por `appProperties.lumeoRole`, nunca pelo nome: sobrevive a renomear e mover.
- A pasta "Lumeo" da versão anterior é **adotada** como raiz. Se dois aparelhos criarem a raiz ao mesmo tempo, vale a mais antiga.
- **Deduplicação por sha256** (`appProperties.lumeoSha256`); republicação no **mesmo id** (o link não muda, a `version` muda e a moderação percebe).
- **Só arquivos públicos** recebem "qualquer pessoa com o link: leitor"; pastas e projetos privados nunca.
- **Cota** conferida antes de enviar (tamanho + 10 %).
- **Erros**: 401 → renova o token uma vez e depois pede reconexão; 429/5xx → espera exponencial (até 5 tentativas). Códigos próprios para Drive cheio, limite de download e arquivo marcado como abusivo.

### Testes
- `tests/DriveWorkspace.test.ts` (10 testes), com um **Drive simulado** (`tests/support/FakeDrive.ts`) que responde às mesmas consultas (`appProperties`, pastas, upload resumível, permissões, cota, erros). Cobre:
  - estrutura única e reencontrada após renomear; adoção da pasta antiga; raiz mais antiga;
  - destino certo; só o arquivo fica público; sem reenvio do mesmo conteúdo; republicação no mesmo id com nova versão;
  - recusa antes de enviar sem espaço;
  - renovação do token e pedido de reconexão;
  - espera exponencial e códigos de limite;
  - várias contas: seletor, padrão, mesma conta não duplica, desconectar revoga;
  - status cheio e reconectar; primeira publicação pede a conta; link colado; Drive cheio na publicação;
  - escopo mínimo e pedido padrão do plugin inalterado.
- `tests/CommunityClient.test.ts`: publicação pela nova estrutura, só o arquivo compartilhado, acesso negado.
- `GoogleDriveAuthorizationPluginTest.java`: só e-mails de conta válidos.
- Layout: tela `driveAccounts` (e-mail longo, conta quase cheia, autorização vencida), mais `myWorks` e `publish`: 0 problemas nos 4 idiomas, 2 temas, 3 tamanhos.

### Pendências da etapa
- No site, o `WebDriveTokenSource` depende do cliente OAuth web (`VITE_GOOGLE_CLIENT_ID`) com as origens do domínio. É configuração de console e precisa da sua autorização.
- Os **projetos privados** do Estúdio passam a usar `Projetos privados/` na etapa do editor visual (sincronização de projetos).

---

## Etapa 4: Estúdio visual (Konva e pdf-lib)

### O que foi feito

| Peça | Arquivo | O que faz |
|---|---|---|
| Documento visual (schema 2) | `src/studio/visual/VisualDocument.ts` | Páginas com elementos livres: **texto, imagem, quadro, balão (fala, pensamento, grito, recordatório) com cauda, forma**. Coordenadas normalizadas (1000 de largura). **Conversão automática** dos projetos antigos: quadros, imagens, balões e capa viram elementos editáveis, sem perder nada. |
| Modelo do editor | `VisualEditorModel.ts` | Adicionar, mudar, apagar, duplicar, travar, ordem das camadas, empurrar com as setas, páginas (nova, duplicada, mover, apagar), fundo. **Desfazer/refazer** com teto de 200 passos; arrastar ou digitar contam como **um passo**. Sem DOM: testado em Node. |
| Desenho único | `SceneRenderer.ts` (`drawElement`) | A **mesma função** desenha no editor (dentro de cada forma Konva) e nas exportações: o que se vê é o que se exporta. |
| Editor visual | `src/views/studio/visual/VisualEditorView.ts` | Konva **carregado sob demanda**. Mover, redimensionar e girar com alças; tocar duas vezes num texto ou balão para escrever no lugar; painel de propriedades (fonte, tamanho, cor, alinhamento, negrito, itálico, tipo de balão, personagem, imagem e encaixe, borda, preenchimento, rotação, opacidade); lista de camadas; miniaturas das páginas; importar páginas inteiras. **Atalhos:** Ctrl+Z, Ctrl+Shift+Z/Ctrl+Y, Ctrl+D, Delete, setas (Shift: passo maior), Esc. |
| Layout | `src/styles/studio.css` | Celular: uma coluna. **A partir de 64rem (tablet deitado, computador): três colunas** (páginas, tela e propriedades/camadas); a tela da página se ajusta ao espaço. |
| HQ | `ComicEditor.ts` | O formulário antigo deu lugar ao editor visual página a página. |
| Capa (livro e HQ) | `StudioEditor.ts` | "**Editar capa**" abre a capa no editor visual. Título e autor da capa acompanham os campos enquanto ainda dizem o mesmo. |
| Salvamento | `VisualStore.ts` | O documento visual fica ao lado do projeto (`lumeo:<conta>:studio:visual:<id>`), salvo 0,7 s depois de cada mudança e ao sair; apagado com o projeto (e suas imagens). |
| **PDF de livro com texto de verdade** | `src/studio/export/BookPdfWriter.ts` | pdf-lib com as fontes padrão do PDF: texto **selecionável e pesquisável**, A5, capítulos em página nova, número de página, capa na primeira página, metadados. Caracteres sem glifo viram "?" em vez de falhar. pdf-lib carregado **só ao exportar**. |
| Exportação | `StudioExportService.ts` | Com documento visual: páginas e capa vêm dele (CBZ, EPUB, PDF). Sem ele: o caminho anterior. |

### Dependências
`konva@10.9.1` e `pdf-lib@1.17.1`, versões fixas e estáveis, com **0 vulnerabilidades**. Cada uma fica num pedaço próprio do build: o pacote principal não as carrega.

### Testes
- `tests/StudioVisual.test.ts` (12 testes):
  - conversão dos projetos antigos; documento estragado; armazenamento;
  - todos os tipos de elemento; desfazer/refazer; arrastar e digitar como um passo; camadas, travar e páginas; modo capa; teto do histórico;
  - **PDF com texto extraível** (conferido com o pdf.js): acentos, aspas, travessão, emoji vira "?", metadados, tamanho;
  - desenho de quadro, balão e imagem ausente (contexto 2D simulado);
  - exportação usando o documento visual (CBZ com capa e páginas, sem as páginas vazias; PDF de livro em texto).
- **Layout em Chrome real:** HQ no editor visual, livro e capa no editor visual, nos 4 idiomas, 2 temas, celular, celular pequeno, tablet e **desktop 1440 px** (`LUMEO_I18N_DESKTOP=1`). 0 problemas.
- **Build:** Konva, pdf-lib e Firebase em pedaços separados.
- **Regressão:** 1865 de 1866 (só a falha antiga do catálogo).

### Pendências da etapa
- Fontes de quadrinhos e máquina de escrever embutidas (OFL); hoje usam as fontes do sistema.
- Sincronizar os projetos privados com "Projetos privados" no Drive (o espaço de trabalho já existe; falta o envio dos projetos e a resolução de conflitos entre aparelhos).
- PDF de livro com Literata embutida (hoje Times, padrão do PDF).

---

## Etapa 5: páginas públicas de autores e obras aprovadas

### O que foi feito

| Peça | Arquivo | O que faz |
|---|---|---|
| Rotas públicas (sem login, só leitura) | `supabase/functions/_shared/communityService.ts` (`publicPage`) | `GET /community/public/work/<id>` e `/community/public/author/<uid>`: **só obra publicada de autor ativo** e o perfil com as obras publicadas. Nunca rascunho, revisão, nota da moderação, denúncia ou dado de outro leitor. Com cache de CDN (`s-maxage=300`, `stale-while-revalidate`). Todo o resto continua exigindo login. |
| Página HTML | `server/src/publicPages/PublicPageRenderer.ts` | `/obra/<id>` e `/autor/<id>` em HTML simples, sem script. Título, sinopse, gênero, autor, criação (com ou sem IA), curtidas. **Open Graph e Twitter Card** (prévia no WhatsApp e redes), **JSON-LD** (`Book`/`ComicStory`), link canônico. Botões **"Ler no Lumeo"** e **"Baixar o Lumeo para Android"** (link oficial da Play). Idioma da obra (4 idiomas), temas claro e escuro, celular e computador. **Tudo o que vem do autor é escapado**; imagens só dos servidores do Google. |
| Função da Vercel | `api/share.ts` + `vercel.json` (`/obra/:id`, `/autor/:id`) | Consulta a rota pública (tempo limite de 5 s) e envia a página com cache. Não encontrada → 404; servidor fora do ar → 503 sem cache. As regras do BFF e do app **não mudaram**. |
| Compartilhar | `src/community/LumeoCommunity.ts` | **No site** com domínio configurado (`VITE_LUMEO_PUBLIC_URL`, https): compartilha o link da obra. **No Android: continua só o link da Play** (regra do plugin nativo, sem mudança). |

### Testes
- `tests/PublicPages.test.ts` (8 testes):
  - **Postgres real**: só publicada aparece; rascunho, revisão, rejeitada, removida ou de autor suspenso dão 404; nota da moderação nunca sai; cache; ids estranhos recusados; o resto continua com login;
  - **HTML**: injeção de `<script>` escapada em título, autor e metadados; JSON-LD não fecha a tag; capa e foto de endereço não permitido (inclusive `javascript:`) não aparecem; idiomas;
  - **função da Vercel**: id inválido, 404, servidor fora do ar e sucesso com cache;
  - **regras do `vercel.json`**: rotas novas, BFF intacto;
  - **compartilhar**: link da obra no site, Play no Android, só https.
- Captura num Chrome de verdade: celular (390 px) e computador no escuro (1280 px).
- **Regressão:** 1873 de 1874 (só a falha antiga do catálogo); servidor da Vercel (BFF) 170 de 170; tipos do app, das funções e do servidor ok.

### Pendências da etapa (precisam da sua autorização)
- Domínio próprio e `VITE_LUMEO_PUBLIC_URL`; publicar a função `community` e o site.
- **App Links no Android**: abrir `/obra/<id>` direto no app. Exige `assetlinks.json` no domínio e um `intent-filter` no manifesto, portanto novo build.
- Permitir o link da obra também no compartilhamento do Android: exige ajustar o `LumeoSharePlugin` (hoje aceita só o link da Play) e o teste correspondente.

---

## Etapa 6: moderação automática (Fase 1: nunca publica sozinha)

Conforme [COMMUNITY_MODERATION.md](COMMUNITY_MODERATION.md). Sem APIs pagas de IA.

### O que foi feito

| Peça | Arquivo | O que faz |
|---|---|---|
| Migração (**não aplicada**) | `supabase/migrations/202612020001_community_moderation.sql` (+ rollback) | Fila `moderation_jobs`, resultados `moderation_results` (veredito, risco, motivos, impressão digital, versão das regras), impressão digital aprovada (`approved_md5/version/size`), status `unavailable`. Testada: aplica e desfaz em Postgres real. |
| Inspeção do arquivo | `server/src/moderation/FileInspector.ts` | Tipo real pelos primeiros bytes; teto de 300 MB; **ZIP**: entradas, tamanho expandido, **bomba de ZIP**, **caminhos que saem da pasta**, arquivo dentro de arquivo, executáveis (lidos pelos tamanhos declarados, **sem descompactar**); **PDF**: JavaScript, ação de abrir, `Launch`, arquivo embutido, RichMedia, XFA, criptografado (incompleto → humano); **EPUB**: script, eventos `on*`, `javascript:`, iframe e objetos, recurso remoto; texto do EPUB lido para análise. Nada é guardado. |
| Decisão | `server/src/moderation/ModerationPolicy.ts` | **Recusa** só o tecnicamente certo; **pendente** para qualquer sinal, análise incompleta ou inconclusiva; "aprovada" na análise significa "nada encontrado", **nunca publica**. Sem classificador de contexto instalado, o texto não conta como lido: nunca "aprovada". Sinais de texto sem lista de palavrões (links, e-mails, telefones em qualquer formato, repetição). Versão das regras gravada em cada resultado. |
| Worker | `server/src/moderation/ModerationWorker.ts`, `run.ts` | Fila com `FOR UPDATE SKIP LOCKED` (vários em paralelo). **Envio**: metadados do Drive (link inacessível → pendente, com aviso ao autor), download com teto, inspeção, decisão, motivos. **Re-verificação a cada 6 h**: arquivo trocado depois da aprovação sai do feed e volta para revisão; link quebrado vira "indisponível" e some; voltou igual, reaparece. Falha do próprio worker: até 5 tentativas com espera e depois humano, nunca culpa o autor. `run.ts` é o processo para Cloud Run ou VPS (**não implantado**). |
| Ligação com a Comunidade | `communityService.ts` | Enviar para revisão coloca na fila; **aprovar grava a impressão digital** analisada; a **fila do moderador** vem com veredito, risco e motivos, **ordenada por risco**; rota **`/work/open`** ("Ler"): só obra publicada e, com a chave do Drive **no servidor**, confere na hora se o arquivo ainda é o aprovado (trocado → revisão; sumiu → indisponível). Tudo protegido para funcionar com ou sem a migração nova. |
| App | `CommunityApi`, `CommunityWorkView`, `ModerationView`, `CommunityDom`, `LumeoCommunityPlugin.java` | "Ler" passa pela verificação; status "Indisponível"; motivos automáticos em palavras claras para o autor (arquivo inseguro, link inacessível, mudou depois da aprovação); para o moderador, veredito, risco (cor) e motivos. 4 idiomas. Rota nova no plugin nativo. |

### Testes
- `tests/ModerationWorker.test.ts` (12 testes), com **arquivos hostis fabricados no teste**: EPUB e CBZ saudáveis; EPUB com script, eventos, `javascript:` e iframe; PDF com JavaScript, `Launch`, arquivo embutido e criptografado; bomba de ZIP; `../../etc/passwd`; ZIP dentro de ZIP; executável; tipo desconhecido; RAR.
- Decisão: nunca publica; inconclusivo vai para humano; ficção com palavras fortes não é bloqueada.
- **Fila em Postgres real**: classificação e ordem; nada publicado sem moderador; impressão digital na aprovação; arquivo malicioso recusado com código; link inacessível pendente; re-verificação (mesmo arquivo, link quebrado, volta, arquivo trocado); "Ler" com verificação; falha do worker não culpa o autor.
- Layout de moderação, obra e Minhas obras: 0 problemas.
- **Regressão:** 1885 de 1886 (só a falha antiga do catálogo; um teste de tempo de audiolivros oscilou sob carga e passa sozinho 3 de 3). Java 57 de 57; servidor da Vercel 170 de 170; tipos ok.

### Pendências (precisam da sua autorização)
1. Aplicar a migração, publicar a função `community` com `DRIVE_PUBLIC_API_KEY` (segredo do servidor) e implantar o worker (Cloud Run ou VPS, com `SUPABASE_DB_URL` e `DRIVE_PUBLIC_API_KEY`).
2. **Classificadores de contexto e de imagem** (Detoxify/XLM-R, NSFW, CLIP) e **OCR de balões**: entram pela interface `TextClassifier`. Exigem baixar modelos, calibrar com HQs rotuladas e decidir onde hospedar.
3. **Comentários** na moderação automática (estado "verificando").
4. Orientação jurídica para conteúdo envolvendo menores e notificações de direitos autorais.

## Etapa 7: projetos privados pelo Drive (começar no PC, continuar no celular) e escala

### O que foi feito

| Peça | Arquivo | O que faz |
|---|---|---|
| Pastas de projeto no Drive | `src/drive/AuthorDriveWorkspace.ts` | Cada projeto ganha uma pasta própria em **"Projetos privados"** (`<título> [id].lumeo`), achada de novo pelo marcador `lumeoProjectId` mesmo se renomeada. Novos: `putFile` (envio em qualquer pasta, reaproveitando arquivo de mesmo SHA-256), `list` **paginado** (100 por página, até 10 000), `projects`, `read` (`alt=media`), `trash` (lixeira do Drive, 30 dias para recuperar). Só `drive.file`; **nada é compartilhado**. |
| Sincronização | `src/studio/sync/StudioDriveSync.ts` | Envia `projeto.json` (projeto + páginas do editor visual + onde está cada imagem) e as imagens, **cada imagem uma vez só**. Compara cada lado com o que o aparelho sincronizou por último (versão do Drive e hash do projeto local): editado **só de um lado** → esse lado vale; editado **nos dois** → **nada se perde**: o aparelho fica com a sua versão e a outra entra como **cópia** ("… (outro aparelho)", com ids próprios, para apagar uma nunca apagar as imagens da outra); escrito por outro aparelho **entre a listagem e o envio** → também vira cópia, nunca sobrescreve às cegas. Apagado aqui → **lixeira do Drive**; apagado em outro aparelho → **fica guardado aqui** e só volta ao Drive se for editado. Projeto em branco não é enviado. `projeto.json` de fora é conferido (formato, id, tamanho até 20 MB, tipos de imagem) antes de qualquer gravação. Sem autorização/sem espaço: para com o erro, sem perder nada local. Uma execução por vez. |
| Ponte com o Estúdio | `src/studio/sync/StudioCloud.ts`, `LumeoStudio.drive`, `StudioImageRepository.restore` | Usa a conta padrão do Drive (as mesmas contas da Comunidade, separadas do login do Lumeo). **Sincroniza sozinho** ao abrir o Estúdio quando já há conta conectada; o **seletor de contas do Google só abre quando o autor toca no botão**. Erros em palavras claras (reconectar, sem espaço, acesso negado, pausa do Drive). |
| Tela | `src/views/studio/StudioView.ts`, `studio.css`, `studio.ts` | Caixa "Projetos no Google Drive" no Estúdio: explicação, conta, botão "Sincronizar com o Drive", resultado (recebidos, enviados, cópias, falhas). Lista atualizada quando chega algo. 4 idiomas. |
| App | `src/core/App.ts` | Uma `DriveConnectionService` por conta, compartilhada pela Comunidade e pelo Estúdio. |
| Escala do feed | `communityService.feed`, migração `202611290001` | Paginação por **cursor `(published_at, id)`** em vez de data só: nenhuma obra pulada ou repetida quando várias saem no mesmo instante; índices `works_feed (published_at desc, id desc)` e `works_feed_kind` para continuar rápido com milhões de obras. |

### Escala (resumo)
- **Arquivos**: nenhum arquivo de obra ou projeto passa pelo Supabase; vão do aparelho para o Drive do autor. O custo do servidor cresce só com metadados.
- **Feed**: cursor por chave (sem `OFFSET`), índice parcial só de obras publicadas.
- **Projetos privados**: uma listagem paginada por sincronização; imagens enviadas uma vez; nada é reenviado quando nada mudou (testado: zero uploads).
- **Biblioteca**: sequência de mudanças, limites por requisição e por minuto (Etapa 2).
- **Moderação**: fila com `SKIP LOCKED`, vários workers em paralelo (Etapa 6).
- **Páginas públicas**: cache de CDN (Etapa 5).

### Testes
- `tests/StudioDriveSync.test.ts` (12 testes, dois aparelhos e um Drive simulado): começa no PC e continua no celular (projeto, páginas, imagem idêntica byte a byte); sem mudança, zero uploads; edição de um lado chega ao outro e a capa é enviada uma vez; conflito vira cópia com ids próprios e a cópia chega ao outro aparelho; estado perdido com conteúdo igual não cria cópia; apagar → lixeira e, no outro aparelho, guardado até ser editado; projeto em branco não vai; `projeto.json` estranho ou com tipo de imagem perigoso é recusado sem atrapalhar os outros; sem autorização para tudo; corrida entre listagem e envio vira cópia; 130 projetos em várias páginas; seletor de contas só quando o autor pede; erros de espaço e de autorização.
- `tests/CommunityBackend.test.ts`: "escala do feed" (45 obras no mesmo instante, páginas de 20, todas vistas uma vez).
- Layout do Estúdio com a caixa nova (conta longa, cópias e falhas), 4 idiomas, celular, tablet e desktop: 0 problemas.

### Pendências
- Nenhuma nova que dependa de servidor: a sincronização de projetos roda só entre o aparelho e o Drive do autor. No Android ela usa a autorização do Drive que já existe; no site depende do cliente OAuth web (pendência da Etapa 3).

---

## Etapa 8: Estúdio no computador, pastas públicas, prévia na Vercel e transição do domínio

Commit de segurança antes desta etapa: `19cba19c2a9a57a8feaae62f6dbc7edd5179c453` (sem a Meta). A integração da Meta ficou separada no ramo local `meta-app-events`, fora do Lumeo Web.

### O que foi feito

| Peça | Arquivos | O que faz |
|---|---|---|
| Editor visual no computador | `VisualEditorView.ts`, `VisualEditorModel.ts`, `Snapping.ts` | Zoom, encaixe com guias, posição na página, modelos de página, cauda do balão arrastável, camadas ocultas, copiar/recortar/colar, imagens arrastadas ou coladas, páginas reordenadas arrastando, Ctrl+S. Detalhes em [STUDIO.md](STUDIO.md#no-computador-lumeo-web) |
| Fontes embutidas | `src/main.ts`, `StudioFonts.ts`, `SceneRenderer.ts` | Comic Neue, Bangers e Courier Prime (OFL, versões fixas, 0 vulnerabilidades), além da Literata. Baixadas sob demanda, iguais na tela e na exportação |
| Livro com páginas ilustradas | `BookEditor.ts`, `StudioExportService.ts`, `BookPdfWriter.ts`, `ArchiveWriters.ts` | Modos Texto e Páginas ilustradas; PDF e EPUB com as páginas antes dos capítulos |
| Pastas públicas de publicação | `AuthorDriveWorkspace.ts` | Ver [COMMUNITY.md](COMMUNITY.md#google-drive-pastas-públicas-de-publicação). Meus Livros e Minhas HQs públicas desde a criação; raiz e Projetos privados nunca |
| Carregamento sob demanda | `StudioEditors.ts`, `CommunityScreens.ts`, `LazyView.ts` | O pacote principal ficou 53 KB menor que no commit de segurança: o aumento sobre a versão antes do Lumeo Web caiu de 73 KB para 32 KB (+10 KB comprimido) |
| Prévia de teste | `src/features/ComingSoon.ts`, `PreviewCommunityStore.ts` | Com `VITE_LUMEO_PREVIEW_FEATURES=1` no build (só na prévia), o Estúdio e a Comunidade abrem. Sem servidor da Comunidade, a prévia usa uma **Comunidade de demonstração guardada no navegador**, com aviso na tela. **Produção e Android continuam "Em breve"** (o Android nunca, nem com a variável) |
| Transição do domínio | `middleware.ts`, [DOMINIO_LUMEOREADER.md](DOMINIO_LUMEOREADER.md#transição-lumeoreadercom-como-o-próprio-lumeo-web) | `LUMEO_ROOT=app` faz `lumeoreader.com/` abrir o app; `/sobre` continua a página institucional. **Não ativado**, por causa da verificação OAuth em andamento |

### Testes
- `tests/StudioDesktop.test.ts` (13 testes): encaixe e guias; posição na página; modelos; cauda do balão; camada oculta (não desenhada nem exportada); copiar e colar entre páginas; reordenar páginas com desfazer; fontes embutidas e licenças; livro ilustrado em PDF e EPUB; editores sob demanda; atalhos; textos nos 4 idiomas; o que a prévia abre (nunca produção nem Android); Comunidade de demonstração guardada no navegador, sempre com moderação.
- `tests/DriveWorkspace.test.ts`: pastas de publicação públicas uma vez só, raiz e Projetos privados nunca, estrutura criada ao conectar a conta.
- `tests/LumeoReaderDomain.test.ts`: a raiz continua a página da verificação até `LUMEO_ROOT=app`; `/sobre` em qualquer domínio.
- Layout em Chrome real com as telas novas (`studioBookPages`, `studioComicSelected`) nos 4 idiomas, 2 temas, celular, tablet e computador.

### Pendências para a publicação definitiva em lumeoreader.com (cada uma com sua autorização)
1. **Unificar o código de produção.** A Vercel publica o repositório `projeto-lumeo`, que tem Kindle, OPDS e o worker que o `lumeo-app` não tem. O `lumeo-app` tem o app atual (Estúdio, Comunidade, sincronização, Android). Antes de publicar o Lumeo Web é preciso trazer Kindle/OPDS para o `lumeo-app` (ou o contrário) e testar tudo junto.
2. **Firebase**: criar o app web no projeto `lumeo-leitor`; em Authentication > Authorized domains, incluir `lumeoreader.com` e `www.lumeoreader.com`; configurar `VITE_LUMEO_WEB_ACCOUNT=firebase` e `VITE_FIREBASE_*` na Vercel.
3. **Cliente OAuth web** (Google Cloud): origens `https://lumeoreader.com` e `https://www.lumeoreader.com`; escopo `drive.file` na tela de consentimento (não sensível).
4. **Supabase**: migrações da Comunidade, da sincronização da biblioteca e da moderação; publicar `community`, `library`, `premium` (com o CORS do domínio novo) e `account` (exclusão); cadastrar moderadores; `DRIVE_PUBLIC_API_KEY`; implantar o worker de moderação.
5. **Política de Privacidade e Data safety**: perfis públicos, comentários, links de obras e as pastas públicas no Drive do autor. **Termos de uso da Comunidade** e canal de direitos autorais.
6. **Liberar as rotas no site**: tirar o "Em breve" do build de produção web quando o servidor da Comunidade estiver no ar (o Android continua "Em breve" até um novo AAB com os plugins).
7. **Exclusão de conta pelo site** (caminho HTTP com nova confirmação do Google).
8. **Verificação OAuth aprovada** e, depois, a transição da raiz (`LUMEO_ROOT=app`), conforme [DOMINIO_LUMEOREADER.md](DOMINIO_LUMEOREADER.md#transição-lumeoreadercom-como-o-próprio-lumeo-web).

---

## Etapa 9: paridade com o Android, layout em tela inteira e Estúdio estilo Canva

Detalhes, tabela Android × Web e testes: [LUMEO_WEB_PARIDADE.md](LUMEO_WEB_PARIDADE.md).

- **Layout do site:**
  - a janela inteira no computador, só no navegador (`data-platform="web"`, `web-desktop.css`); o Android não muda;
  - barra com os lugares principais e o menu "Mais".
- **Paridade:**
  - Explorar é a biblioteca pessoal do Google Drive (a mesma tela do Android), com "Adicionar link do Drive";
  - Premium com status real e "Assinar no app Android";
  - nenhum botão morto (OneDrive só quando configurado).
- **Estúdio:**
  - importação de páginas (PDF, PNG, JPG, WebP, CBZ e CBR), com escolha de páginas e a forma e a resolução de cada uma;
  - a arte como base editável;
  - prévia no leitor de HQs real (balões, zoom e tela cheia);
  - editor com uma barra só (Importar · Salvar · Visualizar · Exportar · Detalhes).
- **Depende de você:**
  - chave de navegador com a Drive API;
  - app web no Firebase e domínios autorizados;
  - origem OAuth depois da verificação.
