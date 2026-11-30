# Estúdio do Autor e Comunidade Lumeo: especificação técnica v2

**Status:** especificação para aprovação. Nada aqui foi implementado, migrado, publicado ou commitado.
**Base:** commit de segurança `0562bb96ae9d7f6ab0155d080a47d2b5140c664a`, mais o trabalho ainda não commitado descrito em [STUDIO.md](STUDIO.md), [COMMUNITY.md](COMMUNITY.md) e [COMMUNITY_MODERATION.md](COMMUNITY_MODERATION.md).
**Restrições mantidas:** sem APIs de IA pagas. Produção, leitores, Premium, anúncios, autenticação principal e monetização ficam intactos.

Cada seção separa três coisas: **o que já existe**, **o que muda** e **os riscos**.

---

## 1. Visão geral

```
                  ┌────────────── Aparelho do autor (Android ou navegador) ───────────────┐
                  │  Estúdio (editor visual)  ←→  cópia local (IndexedDB)  ←→  fila de sync│
                  │        │ exporta PDF/EPUB/CBZ                     │                    │
                  └────────┼──────────────────────────────────────────┼────────────────────┘
                           │ drive.file (token do próprio aparelho)   │
                           ▼                                          ▼
     Google Drive do AUTOR:  "Lumeo — Meu Feed/"
                              ├── Meus Livros/        (arquivos PÚBLICOS: só o que foi publicado)
                              ├── Minhas HQs/         (arquivos PÚBLICOS)
                              └── Projetos privados/  (projetos editáveis; NUNCA compartilhados)
                           │ ids dos arquivos públicos (nunca tokens, nunca bytes)
                           ▼
     Supabase (schema privado "community"): perfis, ids de arquivo, metadados, moderação, interações
                           │
                           ▼
     Leitor: abre a obra pelo id → servidor confere a impressão digital aprovada → download do Drive
             → importação para a biblioteca e os leitores que já existem
```

**Princípios:**
1. **Os bytes ficam só no Drive do autor**: obras, capas, imagens e projetos. O Lumeo não tem armazenamento de arquivos.
2. **O Supabase guarda identificadores**, nunca URLs montadas, cópias ou tokens.
3. **Privado e público em pastas diferentes**: publicar gera um *snapshot* exportado; o projeto editável nunca é compartilhado.
4. **Permissão mínima `drive.file`**: o Lumeo só enxerga o que ele próprio criou ou o que o autor escolheu explicitamente.
5. **Local primeiro**: o editor funciona sem rede e sincroniza depois.

---

## 2. Estúdio como "mini Canva"

### 2.1 O que já existe (reaproveitar)

| Peça | Arquivo | Uso na v2 |
|---|---|---|
| Domínio orientado a objeto (`StudioProject`, `BookProject`, `ComicProject`) | `src/studio/domain/` | Vira a camada de compatibilidade (schema 1) e a fonte da migração. |
| Geometria de quadros e quebra de texto | `src/studio/render/PageGeometry.ts` | Gera os **modelos de página** (templates) e os quadros iniciais. |
| Paginação de livro | `src/studio/render/BookPaginator.ts` | Continua no PDF de livro de texto corrido. |
| Renderização em canvas | `src/studio/render/StudioRenderer.ts` | Generalizada em `SceneRenderer` (seção 2.4). |
| Importação de imagens (tipos, 25 MB, até 2400 px) | `src/studio/media/StudioImageImporter.ts` | Mantida; passa a gerar também a imagem *proxy* de edição. |
| Escritores de PDF, EPUB e CBZ (sem dependência nova) | `src/studio/export/` | Mantidos; recebem páginas desenhadas pelo `SceneRenderer`. |
| Imagens em IndexedDB por conta | `src/studio/media/StudioImageStore.ts` | Vira **cache local**; a fonte da verdade passa a ser o Drive. |
| Salvar no aparelho / compartilhar | `StudioFileSaver.ts`, `LumeoStudioFilesPlugin.java` | Mantidos. |

### 2.2 Modelo de documento v2 (schema 2)

Um documento é uma lista de **páginas**; cada página é uma **cena** de elementos posicionados. As coordenadas são **normalizadas**: a largura da página vale 1000 unidades. Assim a mesma página renderiza nítida no celular, no tablet e no PC.

```ts
interface StudioDocument {
  schema: 2; id: string; kind: "book" | "comic"; title: string; authorName: string;
  page: { width: 1000; height: number /* 1500 = 2:3; 1414 = A */; bleed: number };
  cover: Page;                       // a capa também é uma página editável
  pages: Page[];                     // HQ e livro ilustrado
  chapters?: Chapter[];              // livro de texto corrido (EPUB reflow), como hoje
  assets: Record<string, AssetRef>;  // imagens usadas, por id
  revision: number;                  // controle de concorrência na sincronização (seção 4.4)
}
interface Page { id: string; background: Fill; elements: Element[]; guides?: Guide[] }
type Element = TextBox | ImageEl | Frame | Balloon | Shape | Group;
interface Base { id: string; x: number; y: number; w: number; h: number; rotation: number; z: number; locked?: boolean; opacity?: number }
interface TextBox extends Base { type: "text"; spans: Span[]; align: "left"|"center"|"right"|"justify"; font: FontRef; size: number; lineHeight: number; color: string }
interface ImageEl extends Base { type: "image"; asset: string; crop: Rect; fit: "cover"|"contain"; flip?: boolean }
interface Frame   extends Base { type: "frame"; shape: "rect"|"polygon"; points?: Point[]; border: Stroke; content?: ImageEl }   // quadro de HQ
interface Balloon extends Base { type: "balloon"; style: "speech"|"thought"|"caption"|"shout"|"whisper"; tail?: Point; text: TextBox; speaker?: string }
interface Shape   extends Base { type: "shape"; shape: "rect"|"ellipse"|"line"; fill: Fill; stroke: Stroke }
interface Group   extends Base { type: "group"; children: Element[] }
interface AssetRef { driveFileId: string | null; sha256: string; width: number; height: number; mime: string; localKey?: string }
```

**Migração schema 1 → 2**, automática e sem perda:
- cada `ComicPage` vira uma `Page`;
- os quadros viram `Frame`, posicionados por `panelRects()`;
- a imagem de cada quadro vira `Frame.content`;
- os balões viram `Balloon`, empilhados no topo do quadro como no PDF atual;
- a capa atual (tema, imagem e título) vira `cover: Page` com `ImageEl` e `TextBox`.

O schema 1 continua sendo lido; o schema 2 é escrito a partir da primeira edição.

### 2.3 Editor

| Recurso | Celular | Tablet/PC |
|---|---|---|
| Seleção, mover, redimensionar, girar (alças) | Toque, pinça para zoom | Mouse, roda para zoom, Shift para manter proporção |
| Desfazer/refazer | Botões | Ctrl+Z / Ctrl+Shift+Z |
| Camadas, alinhar, distribuir, guias e encaixe | Folha inferior | Painel lateral direito |
| Texto (fonte, tamanho, cor, alinhamento) | Edição sobre a página | Idem, com atalhos |
| Modelos de página (os 5 layouts atuais e outros) | Galeria | Galeria |
| Miniaturas das páginas, reordenar arrastando | Faixa horizontal | Coluna à esquerda |
| Imagens: importar, recortar, ajustar | Galeria do aparelho | Também arrastar do computador; no navegador, o Google Picker (seção 3.5) |
| Balões com cauda arrastável | ✓ | ✓ |

**Motor de edição**, recomendação: **Konva** (MIT, cerca de 150 KB minificado, toque e pinça nativos, alças de transformação prontas).
- O Konva fica **só na camada de visualização**; o modelo de documento (2.2) é nosso e serializável.
- Alternativas avaliadas:
  - Fabric.js (MIT): mais pesado; o modelo de objetos dele tende a virar o formato salvo.
  - Canvas/SVG próprio: sem dependência, mas é preciso reescrever seleção e transformação, com mais risco e tempo.
- O Estúdio é **carregado sob demanda** (`import()` dinâmico). Ele não pode pesar na abertura do app nem dos leitores; o build atual já avisa de pedaços acima de 500 KB.

**Histórico**: padrão *Command* (cada ação sabe se desfazer), com teto de cerca de 200 passos por sessão, guardado na memória e não no Drive.

**Fontes**: um conjunto pequeno de fontes **OFL embutidas** (Literata já está no projeto, mais 4 a 6 para títulos e balões), funcionando sem rede no Android. Fontes remotas não são usadas no PDF.

### 2.4 Renderização e exportação

`SceneRenderer` desenha uma `Page` em canvas a partir do modelo. É usado na tela (miniaturas), no PDF, no CBZ, no EPUB de layout fixo e na imagem de capa publicada.

- **Imagens de edição × originais**: o editor usa *proxies* de até 2048 px; a exportação usa os originais do cache local ou do Drive.
- **PDF de livro com texto selecionável** (pendência atual): exige embutir subconjunto de fonte. Proposta: avaliar `pdf-lib` + `fontkit` (MIT, cerca de 300 KB, também sob demanda) só na exportação. Sem isso, o PDF de livro continua em imagens e o EPUB segue sendo o formato de texto.

### 2.5 Riscos

- **Desempenho em celulares modestos** com páginas de muitas imagens. Mitigação: *proxies*, renderização sob demanda das miniaturas e limite de cerca de 60 elementos por página.
- **Edição de texto rica sobre canvas é a parte mais difícil** (cursor, seleção, IME do teclado Android). Mitigação: editar num `contenteditable` posicionado sobre o elemento e só devolver ao canvas ao terminar.
- **Tamanho do bundle.** Mitigação: carregamento sob demanda; nada do Estúdio no caminho dos leitores.

---

## 3. Google Drive do autor: estrutura e contas

### 3.1 O que já existe

| Peça | Onde | Observação |
|---|---|---|
| Autorização nativa com escopo parametrizável | `GoogleDriveAuthorizationPlugin.java` | **Não escolhe a conta** (`setAccount` não é usado) e **não informa qual conta** autorizou. Hoje o pedido padrão é `drive.readonly`. |
| Autorização web (GIS) | `GoogleDriveAuthorizationProvider.ts` | Token de cerca de 1 h, sem refresh no navegador. |
| Transporte público por chave restrita ao app | `PublicGoogleDriveTransport.ts` | Lê arquivos "qualquer pessoa com o link" sem token. É a base para os **leitores** abrirem obras. |
| Listagem paginada, atalhos, retomada de download, teto de 256 MB, mapeamento de erros (cota, 401/403/404, chave recusada) | `GoogleDriveLibraryService.ts` | Reaproveitar integralmente na leitura. |
| Assinatura real do arquivo | `DriveFileSignature.ts` | Usada antes de importar. |
| Listas de links por conta, histórico, lixeira e estado de sync | `GoogleDriveLibraryRepository.ts` (Drive pessoal) | Modelo de referência para a lista de **contas conectadas**. |
| Envio ao Drive do autor (pasta "Lumeo", upload resumível, permissão de leitor) | `src/community/AuthorDrive.ts` (não commitado) | Evolui para o `AuthorDriveWorkspace` (3.3). |

### 3.2 Estrutura de pastas

```
Lumeo — Meu Feed/                         appProperties.lumeoRole = "feedRoot"
├── Meus Livros/                          lumeoRole = "publicBooks"
│   └── <Título> [<workId curto>]/        lumeoRole = "work", lumeoWorkId = <uuid>
│       ├── obra.epub | obra.pdf          lumeoRole = "workFile", lumeoSha256 = …
│       └── capa.jpg                      lumeoRole = "workCover"
├── Minhas HQs/                           lumeoRole = "publicComics"   (mesma forma; obra.cbz | obra.pdf)
└── Projetos privados/                    lumeoRole = "privateProjects"
    └── <Título> [<projectId curto>].lumeo/   lumeoRole = "project", lumeoProjectId = <uuid>
        ├── projeto.json                  documento schema 2 (2.2)
        ├── miniatura.jpg
        └── imagens/<sha256>.jpg|png|webp lumeoRole = "asset", lumeoSha256 = …
```

- **Identificação por `appProperties`, nunca por nome.** Se o autor renomear ou mover uma pasta, o Lumeo a reencontra por `files.list` com `appProperties has { key='lumeoRole' and value='feedRoot' }`. Com `drive.file`, a busca enxerga só o que o app criou, que é exatamente o que se quer.
- **A pasta "Lumeo" atual** (criada pelo `AuthorDrive.ts`, ainda não publicado) passa a ser marcada e reaproveitada como `feedRoot`, sem criar outra.
- **Só arquivos e pastas de obras publicadas ganham permissão "qualquer pessoa com o link: leitor".** As pastas raiz e "Projetos privados" **nunca** são compartilhadas. Um teste deve garantir isso.

### 3.3 Reaproveitar sem duplicar

| Situação | Regra |
|---|---|
| A pasta raiz já existe (achada por `appProperties`) | Reutiliza. Se houver duas (por exemplo, criadas em dois aparelhos ao mesmo tempo), fica a mais antiga; o conteúdo da outra é movido e ela é removida. |
| Imagem já enviada | Endereçamento por conteúdo: `lumeoSha256` em `appProperties`. Antes de enviar, procura por hash dentro do projeto; se existir, só referencia o `fileId`. |
| Republicar uma obra | **Atualiza o mesmo arquivo** (`PATCH` de upload em `files/{id}`), mantendo o `fileId` e a permissão. O link não muda e o Supabase não ganha registro novo. A nova versão volta para moderação (seção 6). |
| Exportar sem mudanças | Compara o `sha256` local com o `lumeoSha256` do arquivo: se for igual, não envia. |
| Arquivos antigos do autor, não criados pelo Lumeo | Com `drive.file`, o app **não os vê**. São três caminhos: (a) colar o link compartilhável, que o transporte público já lê; (b) no navegador, o **Google Picker** (escolher no Picker concede acesso `drive.file` àquele arquivo); (c) reenviar pelo Estúdio. |

### 3.4 Várias contas Google Drive no mesmo perfil de autor

**Separação de identidades:**
- A **conta Lumeo** (Firebase) continua sendo a única identidade do app.
- **Conexões Drive** são autorizações à parte, de 0 a N por perfil de autor. Nenhuma altera o login.

**Modelo local** (por conta Lumeo, ao lado de `lumeo:<conta>:community`):
```ts
interface DriveConnection {
  id: string;                    // local
  email: string;                 // para a pessoa reconhecer (about.user.emailAddress)
  permissionId: string;          // identificador estável da conta no Drive (about.user.permissionId)
  feedRootId: string | null;     // "Lumeo — Meu Feed" nessa conta
  isDefault: boolean;            // onde novos projetos são salvos
  status: "ok" | "reauthorize" | "full";
  lastQuota?: { limit: number | null; usage: number; at: string };
}
```

**Android: mudança necessária no plugin nativo** (pequena, isolada):
- `authorize({ scope, account? })` → `AuthorizationRequest.Builder.setAccount(new Account(email, "com.google"))` quando uma conta for indicada. Sem conta indicada, o Google mostra o seletor de contas.
- Depois de autorizar, o app chama `about.get?fields=user(emailAddress,permissionId),storageQuota` para saber **qual** conta respondeu.
- Desconectar: esquecer o token local e oferecer o atalho para "Apps conectados à sua Conta Google". A revogação programática depende da versão do `play-services-auth` (a confirmar).
- Sem refresh token no aparelho. Quando o token de 1 h vence, um novo `authorize` com a mesma conta devolve outro **sem tela** enquanto a permissão estiver concedida.

**Navegador**: GIS `initTokenClient` com `hint: email`; `prompt: ""` para renovar sem tela e `"select_account"` para adicionar outra conta.

**Supabase (opcional, só para continuar em outro aparelho)**: `author_drive_links(uid, permission_id_hash, feed_root_id)`. Não guarda token nem e-mail: só o suficiente para, no outro aparelho, mostrar "este projeto está na conta …" e pedir a autorização certa. Alternativa sem banco: o autor escolhe a conta e o app procura o `feedRoot`.

### 3.5 Espaço, autorização vencida e limites

| Situação | Detecção | Comportamento |
|---|---|---|
| **Mostrar espaço** | `about.get` → `storageQuota.limit/usage` (`limit` ausente = ilimitado, contas Workspace) | Barra "x GB livres de y" por conexão, atualizada ao abrir o Estúdio e depois de cada envio. |
| **Sem espaço antes de enviar** | `limit - usage < tamanho × 1,1` | Não começa o envio; sugere outra conta conectada ou liberar espaço. Sem oferta paga do Lumeo. |
| **Sem espaço durante o envio** | 403 `storageQuotaExceeded` | O envio resumível para; o projeto local fica intacto; status `full`. |
| **Autorização vencida** | 401 | Renova sem tela uma vez; se falhar, status `reauthorize` e aviso "Reconectar conta x". A fila de sync espera. |
| **Autorização revogada** | 401/403 depois da renovação | Igual ao anterior, sem perda local. |
| **Limites de requisição** | 429, `rateLimitExceeded`, `userRateLimitExceeded` (já mapeados) | Espera exponencial com variação aleatória, no máximo 5 tentativas, e só então aviso. |
| **Limite de download de arquivo popular** | 403 `downloadQuotaExceeded` (**não mapeado hoje**) | Aviso para o leitor "muitos downloads agora, tente mais tarde ou abra no Drive". Para o autor, sugestão de republicar dividido em partes. Risco em 9.2. |
| **Arquivo marcado como abusivo pelo Google** | 403 `cannotDownloadAbusiveFile` | A obra sai do feed e vai para moderação. |

---

## 4. Projetos privados e sincronização entre aparelhos

### 4.1 O que já existe
- Projetos no `localStorage` por conta e imagens no IndexedDB por conta, apagados com a conta.
- Salvamento automático a cada 0,7 s, local.

### 4.2 O que muda: local primeiro + Drive como fonte da verdade
1. Edição sempre na **cópia local** (IndexedDB, que passa a guardar também o documento, não só imagens: `localStorage` é pequeno para schema 2).
2. **Fila de sincronização** por projeto: envio debounced (cerca de 15 s depois da última mudança, ao sair do editor e ao voltar a ficar online).
3. Envio de `projeto.json` + imagens novas (por hash) + `miniatura.jpg` para `Projetos privados/<projeto>.lumeo/`.
4. Ao abrir num aparelho, lista `Projetos privados` (`appProperties lumeoRole=project`, paginado) e baixa só o que mudou (`version` > a conhecida).

### 4.3 Começar no PC e continuar no celular
- **Mesma conta Lumeo** (o Lumeo Web adota Firebase Auth: ver [LUMEO_WEB_PLAN.md](LUMEO_WEB_PLAN.md)) + **mesma conta Drive conectada**.
- A lista "Seus projetos" junta os projetos locais e os do Drive, com um selo "no aparelho", "no Drive" ou "pendente de envio".

### 4.4 Concorrência e conflitos
- Cada `projeto.json` carrega `revision` e o envio grava `appProperties.lumeoRevision`.
- Antes de sobrescrever, o app confere a `version` do arquivo no Drive. Se mudou desde a última leitura, **há conflito**:
  - **Mesclagem por página**: páginas alteradas só de um lado entram direto. Se a mesma página foi alterada nos dois lados, prevalece a versão local e a outra vira "Cópia de <página>" no fim.
  - Nunca se perde trabalho: em último caso, salva "<projeto> (conflito <data>).lumeo".

### 4.5 Riscos
- **Cota de requisições** num editor que salva muito. Mitigação: debounce, envio por diferença e só imagens novas.
- **Projetos grandes** (centenas de imagens) na primeira sincronização. Mitigação: envio em segundo plano, com progresso e retomada (upload resumível).
- **Autor que mexe na pasta pelo app do Drive**: arquivos movidos continuam achados por `appProperties`; apagados são reenviados a partir do local, se existirem.

---

## 5. Supabase: só identificadores, metadados e interações

### 5.1 O que já existe
A migração `202611290001_community.sql` (**não aplicada**): schema privado, RLS, sem políticas, perfis, obras, interações e moderação. Ela ainda guarda `cover_url`, `drive_url` e `photo_url` (URLs montadas).

### 5.2 O que muda (antes de aplicar a migração)

| Hoje (proposta v1) | v2 | Por quê |
|---|---|---|
| `drive_url`, `drive_file_id` | Só `drive_file_id` + `drive_resource_key` (opcional) + `drive_kind` (file/folder) | A URL é derivada no cliente; nada duplicado, nenhum link de outro domínio possível. |
| `cover_url` | `cover_file_id` | A capa também é arquivo do Drive do autor. |
| `photo_url` (Google ou Drive) | `photo_source` + `photo_file_id` (Drive) ou nada (Google: a foto vem da sessão Firebase do próprio autor e é publicada por ele) | Sem URLs arbitrárias. |
| `approved_fingerprint` texto | `approved_md5`, `approved_version`, `approved_size`, `approved_at` | Comparação exata (seção 6). |
| `format` | Mantido | — |
| — | `work_files` (opcional, para obra em pasta com vários arquivos): `work_id, file_id, md5, version, size, ord` | Pasta de capítulos ou volumes. |
| — | Índice único `(drive_file_id)` em obras não removidas | **Impede o mesmo arquivo publicado duas vezes**, inclusive por contas diferentes. |

**O Supabase nunca guarda**: tokens Google, e-mails de contas Drive, bytes, miniaturas, URLs de imagem de terceiros nem projetos privados (nem ids deles).

---

## 6. Publicação, moderação e alterações depois da aprovação

**O que já existe:**
- Fluxo rascunho → em revisão → publicada/rejeitada; edição volta à revisão.
- Fila do moderador, denúncias, bloqueios, suspensão, registro de moderação e exclusão de conta (`eraseAccount`), testados em PGlite.
- A arquitetura de moderação automática está em [COMMUNITY_MODERATION.md](COMMUNITY_MODERATION.md).

**O que muda:**
1. **Publicar = exportar um snapshot.** O Estúdio exporta para `Meus Livros`/`Minhas HQs` (mesmo `fileId` em republicações) e envia ao servidor só `{ fileId, resourceKey?, md5, version, size }` lidos do próprio Drive.
2. **O servidor confere sozinho.** Com uma chave de API do servidor (nunca no app) ou pelo worker de moderação, lê os metadados do arquivo e grava o que **ele** leu, não o que o app disse.
3. **Aprovação grava a impressão digital** (`approved_md5/version/size`).
4. **Verificação na leitura**: o app pede `/work/open`. O servidor confere a `version` atual no Drive (uma chamada leve) e só devolve o `fileId` se bater. Se mudou, a obra **sai do feed**, volta para revisão e o leitor vê "em atualização".
5. **Verificação periódica** pelo worker (a cada 6 h), em lotes paginados por `updated_at`.
6. **Pasta como obra**: a impressão digital é o hash da lista ordenada `(fileId, md5, version)`.

**Risco:** entre duas verificações, o autor pode trocar o arquivo, e quem abrir pelo próprio Drive (não pelo Lumeo) verá a versão nova. A verificação na leitura cobre quem abre pelo Lumeo; o restante fica a cargo da verificação periódica e das denúncias.

---

## 7. Integração com a biblioteca e os leitores

**O que já existe e serve como está:**
- download do Drive com transporte público, retomada, teto de tamanho e erros mapeados (`GoogleDriveLibraryService`);
- checagem de assinatura (`DriveFileSignature`);
- importação para a biblioteca (`LocalFileImporter` / `PersonalDriveImporter` / `ImportManager`);
- leitores de PDF, EPUB e CBZ (e CBR).

**"Ler no Lumeo"** (substitui o atual "Ler no Google Drive" como ação principal):
1. `/work/open` (seção 6) devolve `fileId` e `resourceKey`.
2. `GoogleDriveLibraryService.download` pelo transporte público, igual ao Drive pessoal.
3. `checkBookSignature` e depois a importação normal. O `Book` ganha `origin: "community"` + `communityWorkId`, um campo opcional novo, sem mudar o leitor.
4. Abre no leitor existente. Se a obra for atualizada (nova `version` aprovada), a página da obra oferece "Atualizar na biblioteca".

**Decisão pendente sobre monetização (sem mudança até você decidir):** o plano gratuito pede vídeo premiado para downloads do Drive (`RewardGate`, tipo `download`). As opções são:
- (a) tratar a obra da Comunidade como download comum, aplicando a regra existente;
- (b) isentar obras da Comunidade, para incentivar autores.

A recomendação é (a), por manter a regra atual, mas a decisão é sua. "Abrir no Google Drive" continua como alternativa sem custo.

**Isolamento:** o Estúdio continua sem ler nem escrever na biblioteca. Para levar uma obra própria à biblioteca, ela é exportada e importada pelo mesmo caminho de qualquer arquivo.

---

## 8. Escala para milhões de autores

### 8.1 Banco (Supabase/Postgres)

| Tema | Proposta |
|---|---|
| **Conexões** | As Edge Functions usam a **URL do pooler (Supavisor, modo transação)**, nunca conexão direta. |
| **Paginação** | *Keyset* em todos os feeds: `(published_at, id) < ($1, $2)`. Nunca `OFFSET`. Hoje o feed usa só `published_at`: incluir o `id` como desempate. |
| **Curtidas e comentários** | Contadores desnormalizados (já existem). Sob muita escrita, uma tabela `work_counters` separada, ou incrementos agregados a cada poucos segundos, para não travar a linha da obra. |
| **Feed "Seguindo"** | Até cerca de 1.000 seguidos: consulta direta (índices `follows(follower_uid)` e `works(author_uid, published_at)`). Acima disso: *fan-out on write* para `feed_items` por leitor, só para autores com poucos seguidores; autores muito seguidos ficam como *fan-out on read*. |
| **Busca** | `tsvector` (português, espanhol e inglês com `unaccent`) + `pg_trgm` para nomes de autores. |
| **Limites contra abuso** | Hoje são contagens por consulta. Em escala: tabela de *token bucket* por `(uid, ação)` com `upsert`. |
| **Volume** | Milhões de obras e dezenas de milhões de interações cabem num Postgres bem indexado. Particionar `likes` e `comments` por hash de `work_id` só se passar de centenas de milhões de linhas. |
| **Leituras públicas** | Rotas **anônimas e cacheáveis** para páginas públicas (web): `GET /public/work/:id`, `/public/author/:id` com `Cache-Control: s-maxage` na CDN. Hoje toda rota exige login Firebase. |

### 8.2 Google Drive

| Tema | Risco | Proposta |
|---|---|---|
| **Cota do projeto Google** | Leitores lendo obras públicas pela chave do app somam na cota de requisições **do projeto Lumeo** (padrão da ordem de 10⁴ por minuto). | Pedir aumento de cota (gratuito, por solicitação); usar cache local (a obra baixada fica na biblioteca); só metadados na verificação de leitura. |
| **Limite de download por arquivo** | Obra viral recebe `downloadQuotaExceeded`. | Mensagem clara; alternativa "abrir no Drive"; dividir em partes. **Não** espelhar em servidor (a regra é não guardar cópias): está documentado como limite. |
| **Capas no feed** | Miniaturas `drive.google.com/thumbnail` **não são uma CDN oficial**: podem limitar acessos ou falhar sem aviso. | Opção A: aceitar o limite, com fallback de capa desenhada (já existe no `CommunityDom.cover`). Opção B: **cache temporário de borda** (CDN, com tempo de vida) só das miniaturas de capa. Fere estritamente "bytes só no Drive", então **depende da sua decisão**. |
| **Cotas por usuário** | Autores sincronizando muito. | Debounce, envio por diferença, espera exponencial. |

### 8.3 Edge Functions e custos

| Item | Ordem de grandeza (confirmar nos preços atuais) |
|---|---|
| **Supabase Pro** | US$ 25/mês de base mais *compute add-on* conforme o tamanho; com milhões de usuários ativos, provavelmente instância maior e réplica de leitura (US$ 100 a 400/mês). |
| **Invocações de Edge Functions** | 2 milhões/mês inclusas no Pro; depois cerca de US$ 2 por milhão. Cache de CDN nas rotas públicas reduz muito esse número. |
| **Saída de dados** | Só JSON de metadados: baixa. Arquivos não passam pelo Lumeo. |
| **Google Drive API** | Sem custo; só cotas. |
| **Worker de moderação** | Ver [COMMUNITY_MODERATION.md](COMMUNITY_MODERATION.md): de R$ 0 a cerca de R$ 30/mês no início, escalando horizontalmente por fila. |
| **Armazenamento** | **Zero** para o Lumeo: está no Drive de cada autor. |

### 8.4 Segurança

- **Tokens Drive** nunca saem do aparelho e nunca vão ao Supabase.
- **Ids de arquivo**: o servidor valida formato e confere no Drive. Nada recebido do app é aceito como fato (md5, version, tamanho).
- **`appProperties` não é controle de segurança**: o autor pode editá-las. Servem só para organização; a validade vem dos metadados lidos pelo servidor.
- **Projetos privados**: nenhuma permissão pública. Um teste garante que só `workFile` e `workCover` recebem `anyone:reader`.
- **RLS**: o schema privado continua sem acesso pelas chaves públicas.

---

## 9. Riscos técnicos consolidados

| # | Risco | Impacto | Mitigação |
|---|---|---|---|
| 1 | Edição de texto rica no canvas em Android (IME, seleção) | Alto | `contenteditable` sobreposto; protótipo antes do resto |
| 2 | Limite de download de arquivos populares no Drive | Alto para obras virais | Mensagem, alternativa "abrir no Drive", divisão em partes; sem cópia |
| 3 | Miniaturas do Drive como capas do feed | Médio | Fallback desenhado; decisão sobre cache de borda |
| 4 | Plugin nativo sem escolha de conta | Médio (bloqueia múltiplas contas no Android) | `setAccount` + `about.get` (mudança pequena e isolada) |
| 5 | Conflitos de edição entre aparelhos | Médio | `revision`/`version`, mesclagem por página, cópia de conflito |
| 6 | Cota de requisições do projeto Google | Médio em escala | Pedido de aumento, cache, debounce |
| 7 | `drive.file` não enxerga arquivos antigos | Baixo | Link colado (transporte público) e Google Picker no navegador |
| 8 | Troca de arquivo depois da aprovação, fora do Lumeo | Médio | Verificação na leitura + periódica + denúncias |
| 9 | Tamanho do bundle | Baixo | Estúdio sob demanda |
| 10 | Migração de schema 1 → 2 dos projetos existentes | Baixo | Migração automática e testada; leitura do schema 1 mantida |

---

## 10. Etapas propostas (cada uma com testes, regressão e sua autorização)

1. **Ajustes da migração da Comunidade antes de aplicar** (5.2) e rota `/work/open` (6). Testes em PGlite.
2. **`AuthorDriveWorkspace`**: estrutura "Lumeo — Meu Feed" por `appProperties`, reaproveitamento, deduplicação por hash, atualização no mesmo `fileId`, espaço e erros (3.2 a 3.5). Testes com `fetch` falso.
3. **Plugin nativo**: `account` opcional e `about.get`; lista de conexões (3.4). Testes Java e TS.
4. **Modelo schema 2 + migração 1 → 2 + `SceneRenderer`**, com exportações iguais às atuais. Testes de equivalência.
5. **Editor visual** (Konva sob demanda), celular primeiro, depois tablet/PC (com o [LUMEO_WEB_PLAN.md](LUMEO_WEB_PLAN.md)).
6. **Sincronização dos projetos privados** com conflitos (4).
7. **"Ler no Lumeo"** pelos leitores existentes (7), depois da sua decisão sobre o `RewardGate`.
8. **Escala**: keyset completo, pooler, rotas públicas cacheáveis, busca (8).
9. **Moderação automática**, conforme [COMMUNITY_MODERATION.md](COMMUNITY_MODERATION.md).

**Estimativa grosseira:** etapas 1 a 4 em cerca de 3 a 4 semanas; editor visual completo (5 e 6) em cerca de 5 a 8 semanas; 7 e 8 em cerca de 2 a 3 semanas.

---

## 11. Decisões que dependem de você

1. **Download de obras da Comunidade**: regra atual de vídeo premiado (recomendado) ou isenção.
2. **Capas no feed**: só miniatura do Drive, ou cache temporário de borda.
3. **Tabela opcional `author_drive_links`** (continuidade entre aparelhos) ou procura manual da conta.
4. **Konva** como motor do editor (recomendado) ou alternativa.
5. **`pdf-lib` + `fontkit` sob demanda** para PDF de livro com texto selecionável.
