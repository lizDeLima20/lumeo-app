# Comunidade Lumeo

Livros e HQs de autores independentes dentro do Lumeo. Cada obra tem capa, sinopse, gênero e perfil do autor. Os leitores podem curtir, comentar, responder, sugerir melhorias, seguir o autor e compartilhar a obra.

> **Estado: pronto no código, NÃO ativado.** A migração SQL e a Edge Function existem só no repositório. Nada foi aplicado no banco de produção e nada foi publicado. Enquanto o servidor não estiver no ar, o app mostra "A Comunidade Lumeo ainda não está aberta. Volte em breve!". A ativação depende da sua autorização (seção 9).

---

## 1. Princípios

1. **As obras ficam no Google Drive do próprio autor.**
   - Nunca no Supabase Storage nem em servidor do Lumeo.
   - O Supabase guarda só perfis, metadados, links, curtidas, comentários, respostas, seguidores, bloqueios, denúncias e o registro de moderação.
2. **Nenhuma obra fica pública sozinha.**
   - O caminho é rascunho → em revisão → publicada (aprovada por um moderador) ou não aprovada (com motivo).
   - Editar uma obra publicada a devolve para revisão.
3. **Nenhuma chave no app.**
   - O app fala com a Edge Function `community` pelo lado nativo (`LumeoCommunityPlugin`) com o token Firebase da conta, igual ao Premium e aos vídeos premiados.
   - O endereço do servidor é público; quem decide é o servidor.
4. **Nada existente muda de comportamento.**
   - Biblioteca, leitores, Premium, anúncios, Firebase, Drive pessoal e barra inferior continuam iguais.
   - As rotas da Comunidade não têm banners: `MONETIZATION.adRoutes` não foi tocado.

## 2. Onde aparece

| Lugar | O quê |
|---|---|
| **Início** | Cartão "Comunidade Lumeo · Histórias de autores independentes" com **Explorar** e **Minhas obras** (abaixo de "Minha biblioteca"). |
| **Menu lateral** | **Comunidade** e, discreto, **Estúdio do autor**. |
| `/community` | Feed: Novidades, Livros, HQs e Seguindo, com filtros por gênero. |
| `/community-work?id=` | A obra: capa, sinopse, gênero, idioma, declaração de IA, autor, **Ler no Google Drive**, curtir, compartilhar, denunciar, comentários com respostas e sugestões. |
| `/community-author?uid=` | O autor: foto, nome artístico, biografia, seguidores e obras, com seguir, bloquear e denunciar. |
| `/my-works` | **Minhas obras**: perfil de autor, **Meus livros / Minhas HQs** (projetos do Estúdio + obras por link) com status, publicar, editar no Estúdio e pessoas bloqueadas. |
| `/community-moderation` | Só para moderadores (o servidor confere). Fila de obras e de denúncias. |

## 3. Fluxo do autor

1. **Perfil de autor**
   - Nome artístico (único), biografia e foto.
   - A foto pode ser nenhuma, a do Google ou uma imagem do aparelho enviada ao **Drive do próprio autor**.
2. **Criar no Estúdio** (ver [STUDIO.md](STUDIO.md)) ou **Cadastrar por link do Drive**.
3. **Publicar**: título, sinopse (≥ 20 caracteres), gênero, idioma e como foi criada (sem IA / com ajuda de IA / gerada por IA, mais detalhes opcionais).
   - **Capa**: a do Estúdio ou uma imagem do aparelho, enviadas ao Drive do autor.
   - **Arquivo**:
     - **Exportar para o meu Google Drive**: PDF, EPUB ou CBZ, gerado no aparelho e enviado para "Meus Livros" ou "Minhas HQs" (pastas públicas do autor, "qualquer pessoa com o link: leitor");
     - ou **colar o link compartilhável** de um arquivo ou pasta do Drive.
   - **Salvar rascunho** ou **Enviar para revisão**. O servidor recusa obras incompletas e diz o que falta.
4. **Revisão** pela moderação. O resultado (e o motivo, se não aprovada) aparece em Minhas obras.

### Google Drive: pastas públicas de publicação

- **Ao conectar a conta do Drive**, o Lumeo cria sozinho a estrutura **Lumeo — Meu Feed** com **Meus Livros**, **Minhas HQs** e **Projetos privados**. As próximas publicações (de qualquer aparelho) reencontram as mesmas pastas pelo marcador `appProperties.lumeoRole`: nada é duplicado, mesmo se o autor renomear ou mover.
- **Meus Livros e Minhas HQs são públicas desde a criação**: "Qualquer pessoa com o link: leitor" (ver e baixar; não aparecem em buscas). O compartilhamento é feito uma vez e marcado na própria pasta (`lumeoShared=1`), então nenhum outro aparelho repete.
- **O leitor não precisa de login no Google** para abrir as obras: elas são públicas por link.
- **A raiz "Lumeo — Meu Feed" e "Projetos privados" nunca são compartilhadas**: no Drive, a permissão de uma pasta passa para tudo o que ela contém. Compartilhar a raiz abriria os projetos privados.
- **Moderação continua obrigatória**: o arquivo fica no Drive público do autor, mas **só entra no feed da Comunidade depois de aprovado**. O Lumeo nunca divulga o link da pasta, só o link do arquivo aprovado.
- O Supabase guarda só os identificadores (id do arquivo, link), metadados e interações. Nenhum arquivo de obra passa pelo servidor.

### Google Drive: permissão mínima

- O envio usa o escopo **`drive.file`**: o Lumeo só enxerga os arquivos que ele mesmo criou no Drive do autor.
- A permissão é pedida só quando o autor escolhe exportar.
- O plugin nativo `GoogleDriveAuthorization` já aceitava o escopo como parâmetro: **nenhuma mudança no Java** foi necessária para isso.
- O link colado é validado no app (`GoogleDriveUrlParser`, o mesmo da importação de links) e de novo no servidor. Só `drive.google.com` e `docs.google.com`.
- Capa e foto precisam estar em servidores de imagem do Google (`drive.google.com/thumbnail`, `lh*.googleusercontent.com`).

## 4. Fluxo do leitor

- **Ler no Google Drive** abre o arquivo do autor (no app do Drive ou no navegador).
- **Curtir**: uma curtida por conta. **Comentar e responder** em um nível de aninhamento (respostas de respostas aparecem dentro da mesma conversa).
- **Sugestão de melhoria** é um comentário marcado, que aparece destacado.
- **Compartilhar** usa o compartilhamento do Android com o texto "Leia «título», de autor, na Comunidade Lumeo. Baixe o Lumeo: <link oficial da Play>".
  - É o único link que sai do app: o plugin nativo `LumeoShare` já recusa qualquer outro.
- **Seguir** autores: aba **Seguindo**.
- **Bloquear** um usuário: nenhum dos dois vê mais as obras e os comentários do outro, e o bloqueado não comenta nas obras de quem bloqueou. O desbloqueio fica em Minhas obras.
- **Denunciar** obra, comentário ou autor com um motivo: spam, ofensivo, sexual, violência, plágio/direitos autorais, risco a menores ou outro.

## 5. Moderação

- **Moderadores** são cadastrados à mão no banco (`insert into community.moderators (uid) values ('<firebase uid>')`), nunca pelo app.
- **Fila de obras**: abrir o arquivo, **Aprovar** ou **Não aprovar** (o motivo é obrigatório e vai para o autor).
- **Fila de denúncias**: agrupadas por alvo, com contagem. As ações são **Descartar**, **Remover conteúdo** (obra ou comentário) e **Suspender autor** (as obras dele somem do feed e ele não escreve mais). Todas as denúncias do mesmo alvo fecham juntas.
- **Registro**: toda decisão vai para `community.moderation_log`.
- **Limites contra abuso** (no servidor):
  - 30 comentários por hora;
  - 20 denúncias por dia;
  - 10 envios para revisão por dia;
  - 1 denúncia por pessoa e alvo (repetir só atualiza a anterior).
- **Moderação automática** (análise de texto, imagens e OCR antes da revisão humana): ver [COMMUNITY_MODERATION.md](COMMUNITY_MODERATION.md).

## 6. Arquitetura

```
App (WebView)                                   Android (nativo)                 Servidor (NÃO publicado)
src/views/community/*  ── LumeoCommunity ──┬─> LumeoCommunityPlugin ─ LumeoServer ─> Edge Function "community"
   CommunityView, WorkView, AuthorView,    │   (rotas fixas /community/*,          supabase/functions/community
   MyWorksView, ModerationView,            │    token Firebase, sem chave)          _shared/communityService.ts
   PublishDialog, AuthorProfileDialog,     │                                          └─ Postgres schema "community"
   ReportDialog                            │                                             (privado, RLS, sem políticas)
                                           └─> AuthorDrive ─ GoogleDriveAuthorization (drive.file) ─> Drive do AUTOR
src/community/
  CommunityTypes.ts    tipos e CommunityError          CommunityApi.ts  interface + NativeCommunityApi + Unavailable
  LumeoCommunity.ts    fachada por conta (perfil em cache, vínculo projeto↔obra, compartilhar)
  AuthorDrive.ts       envio ao Drive do autor (pasta Lumeo, upload resumível, permissão "leitor")
  PreviewCommunityApi  Comunidade em memória: só no `npm run dev` e nas verificações de layout
```

- **Qual API é usada**:
  - Android → `NativeCommunityApi`;
  - navegador em desenvolvimento → `PreviewCommunityApi` (você é moderador nela, para testar o fluxo todo);
  - qualquer outro build → `UnavailableCommunityApi` ("em breve").
- **Uma instância por conta**, como o Estúdio. O vínculo "projeto do Estúdio → obra publicada" fica em `lumeo:<conta>:community:*`.

### Banco (`supabase/migrations/202611290001_community.sql`)

| Tabela | Conteúdo |
|---|---|
| `authors` | uid (Firebase), nome artístico (único, sem diferenciar maiúsculas), biografia, link da foto, status (ativo/suspenso) |
| `works` | autor, tipo, título, sinopse, gênero, idioma, link da capa, link e id do Drive, formato, uso de IA e notas, status, nota da revisão, contadores, `approved_fingerprint` (reservado para detectar troca de arquivo) |
| `likes`, `comments` (com `parent_id` e `kind`), `follows`, `blocks` | Interação |
| `reports`, `moderators`, `moderation_log` | Moderação |

- O schema é privado, com RLS ligado em todas as tabelas, nenhuma política e nenhum acesso para anon, authenticated ou service_role (igual ao `premium`).
- Desfazer: `supabase/manual/community_rollback.sql`.

### Rotas (POST, todas com login Firebase)

- **Leitura**: `/me`, `/feed`, `/work`, `/author`, `/comments`, `/mine`, `/blocks`.
- **Autor**: `/profile/save`, `/work/save`, `/work/submit`, `/work/withdraw`, `/work/delete`.
- **Interação**: `/like`, `/comment`, `/comment/delete`, `/follow`, `/block`, `/report`.
- **Moderação**: `/mod/queue`, `/mod/review`, `/mod/resolve`, `/mod/suspend`.
- O plugin nativo só deixa passar essas rotas.

## 7. Idiomas e layout

- Todos os textos estão em `src/i18n/locales/community.ts`, nos 4 idiomas, gerados de uma tabela única. Os testes exigem cada chave em cada idioma.
- Telas conferidas em Chrome (`npm run test:i18n-layout`): `community`, `communityWork`, `communityAuthor`, `myWorks`, `moderation`, `publish` e `home`. Valem para pt-BR, pt-PT, en-US e es, nos temas claro e escuro, em celular, celular pequeno e tablet.

## 8. Testes

| Arquivo | Cobre |
|---|---|
| `tests/CommunityBackend.test.ts` | Servidor em **Postgres real (PGlite)** com a migração real: validação de links, publicação só após revisão, obra incompleta recusada, rejeição com motivo, edição volta à revisão, curtidas e contadores, respostas e sugestões, limite de comentários, bloqueio, denúncias agrupadas, suspensão, **exclusão de conta** e RLS em todas as tabelas. |
| `tests/CommunityClient.test.ts` | Envio ao Drive (pasta, upload, permissão de leitor, recusa sem autorização), links colados, compartilhamento só com o link oficial, estado "em breve", fluxo completo na prévia, menu, 4 idiomas, nada de anúncio ou chave novos. |
| `android/.../LumeoCommunityPluginTest.java` | Só as rotas da Comunidade chegam ao servidor; o compartilhamento de exportações só aceita PDF, EPUB e CBZ com nome seguro. |

## 9. Para ativar (cada item precisa da sua autorização)

1. **Banco**: aplicar `202611290001_community.sql` no projeto Supabase.
2. **Servidor**: publicar a função: `supabase functions deploy community --no-verify-jwt`, com `SUPABASE_DB_URL` e `FIREBASE_PROJECT_ID` (as mesmas do Premium).
3. **Moderadores**: cadastrar os uids em `community.moderators`.
4. **Exclusão de conta no servidor**: chamar `CommunityService.eraseAccount(uid)` no fluxo de exclusão existente (`supabase/functions/account`). O método está pronto e testado, mas **não liguei** para não mexer em função de produção. **Bloqueia a ativação.**
5. **Google Cloud**: incluir o escopo `drive.file` na tela de consentimento OAuth do projeto. É escopo não sensível: não exige verificação de segurança do Google.
6. **Política de Privacidade e Data safety da Play**: incluir perfis públicos, comentários e links de obras. **Bloqueia a ativação.**
7. **Termos de uso da Comunidade**: regras de conteúdo e direitos autorais, mais um canal para notificação de remoção (direitos autorais).
8. **Novo build do app**: a Comunidade só funciona no Android com os plugins `LumeoCommunity` e `LumeoStudioFiles`. Não gerei APK/AAB.

## 10. Pendências e limites conhecidos

- **Ler dentro do Lumeo**: hoje "Ler no Google Drive" abre o Drive. Importar a obra direto para a biblioteca exige decidir se a importação passa pela regra de vídeo premiado. Fica para uma decisão sua, para não mexer na monetização.
- **Link público da obra na web** (`lumeo-livros.vercel.app/...`, com App Links): ainda não existe. Por isso o compartilhamento usa o link oficial da Play.
- **Notificações** (aprovação, novo comentário, novo seguidor): não implementadas.
- **Paginação de comentários**: até 500 por obra.
- **Moderação automática**: documentada em [COMMUNITY_MODERATION.md](COMMUNITY_MODERATION.md), ainda não implementada.
