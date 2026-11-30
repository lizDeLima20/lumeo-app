# Lumeo Web: diagnóstico e plano de reativação

**Status:** só diagnóstico e planejamento. Nada foi publicado, migrado, commitado ou alterado em produção.
**Base:** commit de segurança `0562bb96ae9d7f6ab0155d080a47d2b5140c664a`, mais o trabalho não commitado da Comunidade e do Estúdio ([COMMUNITY.md](COMMUNITY.md), [STUDIO.md](STUDIO.md), [STUDIO_COMMUNITY_SPEC.md](STUDIO_COMMUNITY_SPEC.md)).

---

## 1. Diagnóstico: o site e o app já são a mesma base de código

**Confirmado.** Existe um único projeto Vite (`src/`) que gera:
- o **site/PWA**: `npm run build` → `dist/`, publicado na Vercel (`vercel.json`: framework vite, cabeçalhos de segurança, CSP, `api/index.ts` como BFF);
- o **app Android**: `npm run build:android` (`vite build --mode android`) → o mesmo `dist/` embalado pelo **Capacitor** (`capacitor.config.ts`: `webDir: "dist"`, comentário "The Android shell consumes the same Vite build used by the PWA").

| Projeto no repositório | O que é | Papel no Lumeo Web |
|---|---|---|
| `src/` + `index.html` + `public/` | **O Lumeo** (leitores, biblioteca, Comunidade, Estúdio) | **É o site original**: reaproveitar, nada de projeto novo. |
| `api/` + `server/` | BFF Node na Vercel: login Supabase, dispositivos, licenças, catálogo, coleções, webhook de pagamento (**provedor de pagamento desligado**) | Reaproveitar o catálogo e as coleções; aposentar aos poucos o login e as licenças (seção 3). |
| `supabase/functions/` | Funções do Premium, vídeos premiados, conta e Comunidade (login Firebase) | Mesmo backend para web e Android. |
| `lumeo-android-site/` | Site institucional estático (privacidade, termos) | Continua separado: não é o app. |
| `pagina-de-vendas/` | Páginas de vendas de livros e HQs (Hotmart) | Continua separado. Pode apontar para o Lumeo Web. |

Hoje as páginas públicas de privacidade e exclusão de conta são servidas pelo mesmo projeto Vercel (`lumeo-livros.vercel.app/privacy`, `/excluir-conta`).

## 2. O que depende de código nativo (Android)

São 23 plugins Capacitor registrados em `src/`. Quase todos já verificam a plataforma e têm comportamento alternativo.

| Funcionalidade | Plugin nativo | No navegador hoje | Plano web |
|---|---|---|---|
| Login | `FirebaseAccount` | Não usado: o site usa **Supabase Auth pelo BFF** | **Firebase Auth JS** (seção 3) |
| Drive (autorização) | `GoogleDriveAuthorization` | GIS (`GoogleDriveAuthorizationProvider`) já existe | Manter; `drive.file` para o Estúdio |
| Drive público (chave restrita ao app) | `GoogleDrivePublicIdentity` | Chave **restrita a Android** não serve no navegador | **Nova chave do navegador**, restrita por domínio |
| Download de livros | `NativeBookDownload` | Download do navegador (`WebCatalogDownloadService`) | Manter |
| Leitor: tela cheia, tela acesa, brilho/ótica, som | `ReaderImmersive`, `ReaderAwake`, `ReaderDisplay`, `ReadingOptics`, `ReaderSound` | Parcial | Fullscreen API, Wake Lock API, CSS; ótica nativa só no Android |
| Segmentação de balões (ONNX) | `ComicSegmentation` | Não roda | Leitura normal de HQ funciona; zoom em balões só no Android (opcional depois: `onnxruntime-web`) |
| Audiolivros em segundo plano | `NativeAudiobook`, `LocalAudio` | `<audio>` (sem tocar em segundo plano com o celular bloqueado) | Aceitar o limite; Media Session API |
| Lembrete de leitura | `ReadingReminder` | — | Opcional: notificações web |
| **Anúncios** | `LumeoAds` | Inexistente | **Sem anúncios na web** (seção 7) |
| **Assinatura** | `LumeoBilling` | Inexistente | **Só leitura do status** na web (seção 7) |
| Avaliação na Play, revisão | `PlayReview`, `LumeoReview` | — | Não se aplica |
| Compartilhar | `LumeoShare`, `LumeoContentShare` | Web Share API / área de transferência | Manter |
| Comunidade | `LumeoCommunity` | Prévia em memória (`PreviewCommunityApi`) | **Cliente HTTP** com token Firebase (seção 5) |
| Exportar arquivo do Estúdio | `LumeoStudioFiles` | Download do navegador (já implementado) | Manter |
| Biblioteca antiga e diagnóstico de rede | `LegacyLibrary`, `NetworkDiagnostics` | — | Só Android |

**Conclusão:** uma base única é viável. As diferenças ficam numa **camada de plataforma**: interfaces em `src/platform/` com implementações `android` e `web`, escolhidas uma vez no início, no lugar de verificações espalhadas (hoje há 7 pontos `personalAndroid` só no `App.ts`).

## 3. Incompatibilidade principal: duas identidades

| | Site (hoje) | Android (hoje) |
|---|---|---|
| Login | Supabase Auth (e-mail/senha e Google por ID token) pelo BFF `/api` | Firebase Auth (Google) |
| Identificador | `auth.users.id` (uuid do Supabase) | `uid` do Firebase |
| Acesso | **Licença paga** + limite de dispositivos (`LicenseManager`, `DeviceService`, rota de conflito de dispositivo) | Livre; Premium opcional pela Play |
| Biblioteca | Metadados sincronizados em `public.user_library_books` / `user_preferences` (chave = uuid Supabase) | **Só no aparelho** (sem sincronização) |
| Backend | BFF Vercel + tabelas `public.*` | Edge Functions (`premium`, `rewards`, `account`, `community`) que **verificam o token Firebase** |

**Proposta: Firebase Auth como identidade única**, também no navegador (Firebase JS SDK modular, login Google por *popup*/*redirect*, mais e-mail/senha se você quiser manter).
- O mesmo `uid` em todas as plataformas: o Premium, a Comunidade, a exclusão de conta e as Edge Functions já funcionam assim, sem mudança.
- O Supabase continua sendo **o banco**, acessado pelas Edge Functions que validam o token Firebase (padrão já em produção).
- **Migração dos usuários atuais do site** (se ainda houver):
  - vínculo por e-mail verificado: tabela `account_links(firebase_uid, supabase_user_id)`;
  - cópia de `user_library_books`/`user_preferences` para tabelas por `uid` Firebase;
  - senhas: o Firebase importa hashes bcrypt (Admin SDK `importUsers`), em lote **com sua autorização**.
- **O BFF** continua para catálogo e coleções; login, licenças e dispositivos são aposentados aos poucos (padrão *strangler*), mantendo as rotas antigas até a migração terminar.

**Decisão de negócio necessária:** hoje o site é **acesso pago por licença**; o Android é **gratuito com Premium**. Reativar o site com o login do Android muda esse modelo. Proposta: o site segue o modelo do Android (gratuito, mesmo Premium), e as licenças antigas viram Premium (a origem `hotmart` já existe no backend do Premium). **Precisa da sua confirmação.**

## 4. Dados do usuário: o que sincronizar

| Dado | Hoje | Proposta |
|---|---|---|
| Perfil, preferências, tema, idioma | Site: Supabase; Android: aparelho | Supabase por `uid` Firebase (Edge Function `library`, nova) |
| Biblioteca (metadados, estantes, progresso, marcações, notas) | Site: parcial; Android: só local | Sincronização por item, última escrita vence por campo; progresso = maior posição; fila de saída (o `SyncOutbox` já existe no site) |
| **Arquivos de livros e HQs** | Locais | **Não sincronizar bytes.** Cada aparelho baixa de novo da origem: Drive (ids de fontes e arquivos sincronizados), catálogo ou Comunidade. Arquivos importados do aparelho ficam só no aparelho, com o aviso "disponível só em <aparelho>". |
| Fontes do Drive pessoal (links) | Android: local por conta | Sincronizar a lista de links. O **limite de 10 links / 30 dias já é do servidor**, por conta: não muda. |
| Projetos do Estúdio | Local por conta | Pelo Google Drive do autor ([STUDIO_COMMUNITY_SPEC.md](STUDIO_COMMUNITY_SPEC.md) §4) |
| Comunidade | Servidor | Igual nas duas plataformas |

## 5. Comunidade no site

- `CommunityApi` ganha a implementação **`HttpCommunityApi`**: `fetch` para `/functions/v1/community/*` com `Authorization: Bearer <token Firebase>`. O contrato (rotas e respostas) é o mesmo do plugin nativo.
- A CSP da Vercel já libera o domínio do Supabase; falta liberar os domínios do Firebase Auth.
- **Páginas públicas com link compartilhável**:
  - `lumeo…/autor/<id>` e `lumeo…/obra/<id>` (só obras aprovadas), legíveis **sem login**.
  - **Rotas anônimas e cacheáveis** na função (`GET /public/...`, cache de CDN).
  - Para pré-visualização em WhatsApp e redes (Open Graph), as páginas precisam de **HTML com metadados no servidor**: uma função da Vercel renderiza `<title>`, `og:title`, `og:description` e `og:image` e carrega o app.
  - O compartilhamento da obra passa a usar esse link oficial. **Exige atualizar** o plugin `LumeoShare`, que hoje só aceita o link da Play, e o teste correspondente.
- **Abrir o link no app Android**: App Links (`assetlinks.json` no domínio + `intent-filter` no manifesto). É uma mudança nativa e exige novo build.

## 6. Estúdio no computador

Detalhado em [STUDIO_COMMUNITY_SPEC.md](STUDIO_COMMUNITY_SPEC.md) §2. No site:
- **Layout de três colunas** acima de cerca de 1024 px: miniaturas, tela e painel de propriedades.
- **Atalhos de teclado**, zoom com a roda do mouse, arrastar imagens do computador.
- **Google Picker** (só na web) para escolher arquivos já existentes no Drive com `drive.file`.
- **Continuar no celular**: mesma conta Firebase + mesma conta Drive; projetos em `Lumeo — Meu Feed/Projetos privados`.

## 7. Funcionalidades exclusivas do Android e monetização (sem mudanças)

| Item | Android (mantido como está) | Web |
|---|---|---|
| **Anúncios AdMob** e vídeos premiados | Iguais | **Nenhum anúncio.** AdMob não existe na web; AdSense seria decisão e projeto separados. |
| **Assinatura Premium** (Play Billing) | Igual | **Só exibe o status** (consulta à função `premium` com token Firebase). Sem botão de compra que contorne a Play. |
| Hotmart | — | Continua externa (páginas de vendas); o Premium já reconhece a origem `hotmart`. |
| **Regras do plano gratuito** (vídeos para links e downloads) | Iguais | **Risco**: sem vídeo na web, o usuário gratuito poderia usar o site para escapar da regra. Como as cotas já são do servidor (por conta), proposta: **na web, a mesma cota sem opção de vídeo** (atingiu o limite → Premium ou esperar). Decisão sua. |

**Regra da Google Play**: o app Android não pode direcionar o usuário para comprar fora da Play. O Lumeo Web pode ter suas próprias páginas, mas o app não deve linkar para compra na web.

## 8. Requisitos e incompatibilidades técnicas

1. **Chave pública do Drive para o navegador**: a atual é restrita ao app Android (`X-Android-Package`/`X-Android-Cert`). Criar outra, restrita por **referenciador HTTP** (domínio do Lumeo Web), só com a Drive API.
2. **Cliente OAuth web** com as origens do domínio. A tela de consentimento já precisa de `drive.file` para o Estúdio.
   - `drive.readonly` (usado no Drive pessoal privado) é **escopo restrito**: exige verificação do Google com avaliação de segurança (CASA) se for usado por muitos usuários. Na web, preferir o **transporte público** (links compartilhados) e `drive.file` com Picker.
3. **CSP** (`vercel.json`): incluir `identitytoolkit.googleapis.com`, `securetoken.googleapis.com` e o domínio de autenticação do Firebase (`<projeto>.firebaseapp.com`) em `connect-src`/`frame-src`.
4. **Armazenamento do navegador**: IndexedDB e OPFS têm cotas e podem ser **apagados pelo navegador** (Safari apaga dados de sites não instalados após cerca de 7 dias sem uso). Proposta: pedir `navigator.storage.persist()` (o `StoragePersistenceService` já existe), recomendar instalar o PWA, e tratar a biblioteca local da web como cache reconstruível a partir do Drive e do servidor.
5. **iOS/Safari**: CBR (libarchive WASM) e OCR (tesseract WASM) funcionam, porém mais lentos; o áudio não toca com a tela bloqueada fora de PWA.
6. **Tamanho do bundle**: o build já avisa de pedaços acima de 500 KB. Carregar sob demanda o Estúdio, a Comunidade e os leitores de HQ e CBR.
7. **Service Worker**: o PWA já tem atualização e limpeza de cache (`src/pwa/`). Conferir que a versão nova não sirva HTML antigo depois do deploy.
8. **Domínio**: hoje `lumeo-livros.vercel.app`. Um domínio próprio é recomendado para páginas públicas, App Links e confiança.

## 9. Custos (ordem de grandeza; confirmar nos preços atuais)

| Item | Custo |
|---|---|
| Vercel | O plano Hobby **não permite uso comercial** → Pro, cerca de US$ 20/mês por membro, com cotas de banda e funções generosas para metadados |
| Firebase Authentication (Google, e-mail) | Sem custo nos limites usuais. O Identity Platform cobra só acima de cerca de 50 mil usuários ativos por mês. |
| Supabase | Plano atual. Mais funções e linhas de sincronização; com escala, *compute* maior (ver o custo da Comunidade na SPEC) |
| Google Drive API | Sem custo (cotas) |
| Domínio próprio | Cerca de R$ 40 a 80/ano |
| Avaliação CASA (se usar `drive.readonly` na web) | Pode custar centenas a milhares de dólares por ano: **evitar** com transporte público e `drive.file` |

## 10. Etapas propostas (cada uma com testes, regressão e sua autorização)

1. **Camada de plataforma** (`src/platform/`): mover as diferenças Android/web para interfaces; sem mudança de comportamento no Android. Regressão completa.
2. **Firebase Auth na web**, em ambiente de testes, convivendo com o login antigo atrás de uma *feature flag*.
3. **Funções HTTP para a web**: `HttpCommunityApi`, consulta do Premium e Edge Function `library` (sincronização).
4. **Migração dos usuários antigos do site** (se existirem): vínculo por e-mail, cópia da biblioteca, licença → Premium. Script revisado, **executado só com autorização**.
5. **Chave pública e cliente OAuth da web**, CSP, domínio.
6. **Páginas públicas** de autor e obra (SSR para Open Graph) e compartilhamento por link oficial (exige atualizar o `LumeoShare`).
7. **Estúdio responsivo de computador** (junto com a etapa 5 da SPEC).
8. **App Links no Android** (novo build).
9. **Publicação do site**, primeiro em domínio de *preview*, só com sua autorização.

**Estimativa grosseira:** etapas 1 a 3 em cerca de 3 semanas; 4 a 6 em cerca de 2 a 3 semanas; 7 junto com o editor; 8 e 9 em cerca de 1 semana.

## 11. Decisões que dependem de você

1. **Modelo do site**: gratuito com Premium (como o Android) no lugar da licença paga atual.
2. **Login por e-mail/senha** na web: manter, ou só Google.
3. **Usuários e licenças antigos do site**: migrar ou encerrar.
4. **Plano gratuito na web**: mesma cota do servidor sem vídeos.
5. **Domínio próprio** e **AdSense** (recomendado: sem anúncios na web, por enquanto).
6. **Compartilhamento com link web da obra** no lugar do link da Play (exige atualizar o `LumeoShare`).
