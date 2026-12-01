# Lumeo Android na Google Play

Pacote: `com.lumeo.reader` · `minSdk` 23 · `targetSdk`/`compileSdk` 36 (exigido para apps novos desde 31/08/2026).

## Assinatura

| Chave | Arquivo (fora do repositório) | Uso |
|---|---|---|
| Assinatura do app (release) | `~/.lumeo/release/lumeo-release.jks`, alias `lumeo-release`, SHA-256 `C3:CA:94:DF:8A:18:01:BC:19:80:AB:84:D3:86:22:E8:25:B0:F6:A1:B9:8D:21:B9:8C:73:8B:20:D5:D3:4E:63` | APK da Hotmart (`npm run android:release`) e, via Play App Signing, os downloads da Play |
| **Assinatura dos downloads da Play (Play App Signing, chave do Google)** | Gerada e guardada pelo Google: `CN=Android, O=Google Inc.`. SHA-256 `04:FF:33:46:38:34:B9:C1:21:0A:C0:69:2E:17:D0:D9:20:A4:9A:5B:43:9B:88:0F:AD:14:39:94:71:CF:40:41` (SHA-1 `CE:DD:68:D6:04:6E:30:E1:ED:42:66:C7:F6:93:B4:B2:98:4D:21:3C`); no Android 17+ (rotação híbrida) SHA-256 `8B:F5:EE:26:1B:E0:85:F9:9C:78:56:6F:32:4B:DC:86:55:62:E6:25:45:AE:02:00:8B:C9:CF:E7:C6:CA:5C:01` (SHA-1 `6D:A5:2A:B4:2E:D1:FE:94:DE:22:A3:4B:A6:6F:2A:84:72:46:6B:5C`). Lido do app instalado pela Play em 2026-11-30. **Os downloads da Play não usam a chave de release acima**: um APK assinado com ela não instala por cima do app da Play | O que a Meta, App Links, Firebase e as chaves de API Android precisam reconhecer para quem instalou pela Play |
| Upload | `~/.lumeo/upload/lumeo-upload.jks`, alias `lumeo-upload`, SHA-256 `03:40:5C:AE:44:9E:54:4B:17:8D:E5:BB:67:39:29:7A:0E:AD:4D:F3:B8:F8:81:4D:02:87:F2:21:FE:C8:B0:26` | Só para enviar o AAB (`npm run android:bundle`) |

- Faça backup das duas pastas (`~/.lumeo/release` e `~/.lumeo/upload`) em dois lugares offline. Sem a chave de release não há como atualizar o APK fora da Play.
- O Firebase (`lumeo-leitor`) já tem o SHA-1 da chave de release (`01:B6:3C:5F…`). Como a Play assina com a mesma chave, o login com Google funciona nas instalações da Play sem outro cadastro.

## O que já está no código

- AAB assinado com a chave de upload: `npm run android:bundle` → `~/Downloads/Lumeo-PlayStore-v<versionName>-<versionCode>.aab` (confere o certificado; nunca substitui um AAB existente — cada envio à Play precisa de um `versionCode` maior).
- Anúncios (AdMob + consentimento UMP): plugin `LumeoAdsPlugin`, `src/monetization/AdsController.ts`.
  - Banner adaptativo nas telas Biblioteca, gênero, Explorar, detalhes do livro e Audiolivros (`MONETIZATION.adRoutes`), acima da navegação inferior.
  - Nos leitores, no máximo a cada 5 páginas de livro ou 3 de HQ, só no espaço livre abaixo do conteúdo (`ReaderAdSlot`).
  - Nunca sobre diálogos ou menus abertos, nunca nas configurações. **Os banners aparecem só no plano gratuito** (decisão de 2026-11-26, que substitui a de 2026-11-23): o Premium não vê anúncios (nem banners, nem vídeos premiados) e não tem os limites do plano gratuito; o formulário de consentimento do Google também não é pedido a uma conta Premium.
  - Debug: IDs oficiais de teste do Google.
  - Release: IDs reais em `~/.lumeo/admob.properties`, com duas chaves separadas:
    - `enabled=true` liga só o SDK e os banners (exige `appId` e `bannerId`). Downloads, importações e links do Drive continuam livres.
    - `rewards=true` (só junto com `enabled=true`) liga também os vídeos premiados e as regras do plano gratuito: downloads e links do Drive, capítulos de audiolivros (3 grátis, depois 1 vídeo libera os próximos 3; o saldo segue entre pastas) e importações do aparelho (alternadas, com a vez gratuita autorizada para uso offline). Exige `rewardedId`, a função `rewards` publicada no Supabase e a SSV no bloco (ver `docs/REWARDS_BACKEND.md`).
    - Sem `enabled=true`, o release sai sem anúncios, sem o SDK iniciando e sem a permissão de ID de publicidade.
    - O build recusa IDs fora do formato, IDs de contas AdMob diferentes ou os IDs de teste do Google num release com anúncios.
    - Um **AAB** (qualquer tarefa `bundle`) é recusado se tiver `testDeviceIds`, IDs de teste do Google (mesmo com anúncios desligados), `-PlumeoRewardDiagnostic` (pré-visualização das regras e tela de diagnóstico), `debugRewards` ou for de debug. O APK de teste continua podendo levar tudo isso.
- Play Billing 9.1.0: plugin `LumeoBillingPlugin`, `src/monetization/PremiumManager.ts`, tela `PremiumView` (rota `premium`, item "Lumeo Premium" no menu). Preços vêm do Play, no país de cobrança de quem compra; nada de preço no código.
- Novas compras: **só o Premium anual** (`lumeo_premium`, plano base `annual`, 1 fase, `P1Y`, renovação automática, sem ofertas de entrada). A regra é conferida no app (`annualOffer`) e no nativo (`PremiumOfferRules.java`). Compras antigas de outros produtos continuam restauráveis e válidas no servidor. Sem oferta válida, a compra fica desabilitada: nunca há preço estimado, conversão ou valor de reserva.
- O idioma da interface não define país, moeda nem preço: isso depende da conta Google Play. O app mostra literalmente o `getFormattedPrice()`.
- Regras do Premium (decididas no servidor, `supabase/functions/_shared/entitlement.ts`):
  - Ativo, em carência ou **cancelado dentro do período pago** → Premium (sem anúncios, sem vídeos obrigatórios e sem limites), até a data de expiração.
  - Expirado, suspenso, pausado, revogado ou reembolsado → plano gratuito, com anúncios (se os anúncios reais estiverem ligados).
  - Sem conexão, o app usa a última resposta do servidor, mas uma assinatura que passou da data volta ao gratuito até o servidor confirmar a renovação.
  - Compradores da Hotmart: Premium sem prazo, pelo mesmo mecanismo de conta/e-mail verificado, sem migração para assinatura.
- Idiomas: `pt-BR`, `pt-PT`, `en-US`, `es` (interface) e `values`, `values-pt-rPT`, `values-en`, `values-es` (controles de audiolivros e lembretes). Francês não está incluído nesta etapa.
- Backend atual: Supabase Edge Functions do projeto existente, sem Blaze — ver `docs/PREMIUM_BACKEND.md` e `docs/REWARDS_BACKEND.md`.
  - Conferido de fora em 2026-11-23 (pedidos sem login aos endereços públicos): `premium`, `account` e `account-admin` **respondem** (publicadas); `rewards` **não existe** (404). Migrações, segredos e agendamento não podem ser vistos de fora: conferir com `supabase/manual/premium_preflight_readonly.sql`.
- Backend anterior (Firebase, nunca publicado, mantido como referência): `functions/` (`verifyPlayPurchase`, `getEntitlement`, `playBillingNotifications`, `hotmartWebhook`), `firestore.rules`, `firebase.json`, `.firebaserc`. As recompensas do Firebase (regra antiga de 5 downloads) foram isoladas em `functions/legacy/` e não são compiladas nem publicadas.
- Textos em português, inglês e espanhol.

## Firebase Console (projeto lumeo-leitor)

1. Plano **Blaze** (pago por uso; obrigatório para Cloud Functions). Configure um alerta de orçamento.
2. **Firestore**: criar banco em modo produção, região `southamerica-east1`.
3. Publicar regras e funções (com a CLI do Firebase, depois de autorizado):
   `firebase deploy --only firestore:rules,functions`
4. Segredo da Hotmart: `firebase functions:secrets:set HOTMART_HOTTOK` (o "hottok" da Hotmart).
5. Parâmetro `HOTMART_PRODUCT_IDS`: IDs dos produtos Lumeo na Hotmart (só esses dão Premium).
6. Google Cloud Console (mesmo projeto): ativar **Google Play Android Developer API**; criar o tópico Pub/Sub **`play-billing`** e dar ao `google-play-developer-notifications@system.gserviceaccount.com` o papel *Pub/Sub Publisher* nesse tópico.
7. Anotar o e-mail da conta de serviço usada pelas funções (Compute Engine default ou a definida) para o passo do Play Console.

## Hotmart

- Webhook (v2) apontando para a URL da função `hotmartWebhook`, com o mesmo hottok.
- Premium é concedido quando o comprador entra no app com a **mesma conta Google/e-mail** da compra (e-mail verificado). O acesso é por pedido: reembolsar ou cancelar um pedido não tira o acesso de quem tem outro aprovado.
- [ ] **Antes de ligar anúncios reais: carregar os compradores antigos.** O webhook só recebe eventos novos: sem reenviar os eventos pela Hotmart ou importar a lista para `hotmartBuyers`, quem já comprou veria anúncios.
- [ ] Definir o que fazer com quem comprou com um e-mail e entra no app com outro Google: hoje não há como vincular.

## Google Play Console

**Configuração do app**
- [ ] Criar o app com o pacote `com.lumeo.reader`.
- [ ] **Play App Signing → "Usar a chave de assinatura existente"**: exportar a `lumeo-release` com a ferramenta PEPK indicada pelo Console e enviar `~/.lumeo/upload/upload_certificate.pem` como certificado de upload. Não deixar o Google gerar uma chave nova (quem instalou pela Hotmart não conseguiria atualizar pela Play).
- [ ] Política de privacidade (URL pública; incluir anúncios, ID de publicidade, Firebase Auth, compras).
- [ ] Segurança dos dados: e-mail e ID da conta (login), ID de publicidade e dados de anúncios (AdMob), histórico de compras (Play Billing); criptografia em trânsito; como pedir exclusão de conta.
- [ ] Declaração de anúncios: **sim, contém anúncios**.
- [ ] Classificação indicativa (questionário IARC).
- [ ] Público-alvo: definir faixa etária (se incluir menores de 13, o AdMob precisa de configuração para público infantil).
- [ ] Países de distribuição.
- [ ] Declaração de serviço em primeiro plano `mediaPlayback` (player de audiolivros), com vídeo curto.
- [ ] Permissão `SCHEDULE_EXACT_ALARM` (lembretes de leitura): confirmar que o uso é aceito ou remover.

**Monetização**
- [ ] Perfil de pagamentos.
- [ ] Assinatura `lumeo_premium` com **um plano base ativo: `annual`**, renovação automática, período de 1 ano.
  - Preços de referência, **só para conferência no Console** (nada disto está no código do app):

    | País | Referência anual |
    |---|---:|
    | Brasil | R$ 25,00 |
    | Estados Unidos | US$ 9,99 |
    | Canadá | CA$ 13,99 |
    | Reino Unido | £ 7,99 |
    | Portugal e Espanha | € 8,99 |
    | México | MX$ 179 |
    | Colômbia | COP$ 39.900 |
    | Chile | CLP$ 8.990 |

  - O Console converte o preço base automaticamente para os outros países; edite à mão os países da tabela e revise os demais ou restrinja a distribuição.
  - Sem oferta de entrada ou teste grátis por enquanto (o app mostra o preço do plano base).
  - Não crie o plano `monthly` nem o produto `lumeo_premium_lifetime`. Se já existirem, deixe-os inativos: o app não os oferece.
  - Período de carência e retenção de conta: manter os padrões do Console (o servidor já trata carência como Premium e retenção como gratuito).
- [ ] Notificações em tempo real: tópico `projects/lumeo-leitor/topics/play-billing`.
- [ ] Usuários e permissões: convidar a conta de serviço das funções com "Ver dados financeiros" e "Gerenciar pedidos e assinaturas".

**Monetização com AdMob (código pronto, anúncios reais desligados)**
- IDs oficiais em `~/.lumeo/admob.properties`, com `enabled=false`. Com isso, o release sai sem anúncios e sem exigir vídeos. Debug usa os IDs de teste do Google.
- Etapa 1, só banners: `enabled=true` e nenhuma chave `rewards` (ou `rewards=false`). Não depende de servidor; a tela Premium não promete "sem vídeos" nem "sem limite de links", porque o plano gratuito também não os tem.
- Etapa 2, vídeos premiados: `rewards=true`, só depois dos itens abaixo.
- [ ] Servidor de recompensas: a Edge Function `rewards` do Supabase (**não publicada**: 404 em 2026-11-23), com as migrações `202611210001_ad_rewards.sql` e `202611230001_reward_audio_offline.sql` e o segredo `ADMOB_REWARDED_AD_UNIT`. Passo a passo em `docs/REWARDS_BACKEND.md`. Sem o segredo válido, nenhum vídeo começa e nada é creditado.
- [ ] AdMob → bloco de vídeo premiado → verificação do lado do servidor (SSV) com a URL `https://rasonfawfsvyfhjkinbp.supabase.co/functions/v1/rewards/ssv`. Sem isso, nenhum vídeo real gera crédito.
- [ ] Testes: os blocos de teste do Google não enviam a confirmação assinada, e o servidor **nunca** credita sem ela (não existe modo "confiar no app"). As telas e o fluxo podem ser vistos no APK de teste (`-PlumeoRewardDiagnostic=true`, regras guardadas no celular, sem segurança); o servidor real só se testa com o bloco real num aparelho de teste registrado (`testDeviceIds`), que recebe anúncios de teste pelo bloco real; confirmar no primeiro teste que o callback da SSV chega (`REWARD_CREDITED` nos logs da função) antes de qualquer outro passo.
- [ ] Ligar anúncios reais só com autorização: `enabled=true` (etapa 1) ou `enabled=true` + `rewards=true` (etapa 2), e gerar um novo AAB.
- [ ] Antes de publicar um AAB com anúncios, na Play Console: declaração de anúncios ("contém anúncios"), declaração do ID de publicidade (uso: publicidade ou marketing; o build com anúncios inclui `com.google.android.gms.permission.AD_ID`) e Segurança dos dados (ID de publicidade e interações com anúncios coletados e compartilhados com o Google para publicidade, análise e prevenção de fraude).

**Política de Privacidade: validar antes de publicar** (texto em `src/i18n/PrivacyPolicyContent.ts`, nos 4 idiomas)
- [ ] Revisão jurídica, inclusive da tradução para pt-PT.
- [ ] Identificação do responsável pelos dados e um contato real: o código só tem "canal oficial", sem e-mail.
- [ ] Prazo de conservação dos dados no servidor: hoje não há eliminação automática; o texto diz "enquanto necessário ou até pedido".
- [ ] Exclusão de conta: a Play exige caminho dentro do app e por link na web para apps que criam contas. Hoje só há sair da conta; a exclusão depende de pedido pelo contato.
- [ ] Público-alvo e menores de idade: a política não trata disso, e a escolha afeta os anúncios.
- [ ] Versão pública: `pagina-de-vendas/privacidade.html` não foi alterada e precisa do mesmo conteúdo para servir de URL no Console.
- [ ] Formulário de Segurança dos dados coerente com a política, incluindo o envio de trechos ao MyMemory e de palavras ao Free Dictionary API.

**Pendências externas (nenhuma alterada pelo código)**
- [ ] Disponibilidade do app e do plano em cada país.
- [ ] Preços efetivos conforme a tabela acima.
- [ ] Renovação automática ativa no plano `annual`.
- [ ] Nome e descrição da assinatura localizados em português do Brasil, português de Portugal, inglês e espanhol.

**AdMob**
- [ ] Criar o app no AdMob vinculado ao `com.lumeo.reader` e um bloco de banner adaptativo.
- [ ] Mensagem de consentimento GDPR (e, se aplicável, estados dos EUA) no "Privacidade e mensagens".
- [x] `app-ads.txt` no site do desenvolvedor: `https://lumeo-livros.vercel.app/app-ads.txt` (repositório `projeto-lumeo`). O site do desenvolvedor na ficha da Play precisa ser esse domínio.
- [ ] Conferir no AdMob os IDs do `admob.properties`: app `~3715731681`, banner `/2646192596`, vídeo premiado `/4648493226`.
- [ ] Cadastrar os aparelhos de teste no AdMob antes de testar o release; nunca tocar em anúncios reais.
- [ ] Só depois da validação: `enabled=true` em `~/.lumeo/admob.properties` (e `rewards=true` só na etapa 2).

**Testes**
- [ ] Faixa de teste interno com o AAB; testadores de licença (compras de teste sem cobrança).
- [ ] Contas pessoais criadas depois de nov/2023: teste fechado com 12 testadores por 14 dias antes da produção.
- [ ] Testar com testadores de licença (as renovações anuais de teste duram minutos): compra anual, preço exibido numa conta BR e numa US, restauração, cancelamento (Premium continua até o fim), expiração (anúncios de teste voltam), reembolso/revogação (volta ao gratuito), compra pendente e um comprador da Hotmart (continua Premium).

## Reproduzir um AAB

O AAB `Lumeo-PlayStore-v1.2-5.aab` (SHA-256 `5a044f47afa4b9159208e4a466f5879e5a8b7e767c143469605229e446088b5e`) é gerado com `npm run android:bundle` a partir do commit da versão 1.2, mais o que fica de propósito fora do git:

- `android/app/google-services.json`, `.env.local` e `~/.lumeo/upload/` (chave de upload);
- os modelos das HQs em `android/app/src/main/assets/models/`, abaixo, necessários também para um teste que lê o NOTICE deles;
- `public/ocr/manifest.json` é regravado a cada build: só o horário muda.

| Modelo | SHA-256 |
|---|---|
| `ComicBubbleDetector-NOTICE.txt` | `e5a8dfa210c185447bc0bf9ba2e165a23ccfe68625f7b3b864489809a3624614` |
| `MobileSAM-NOTICE.txt` | `f1fe62a253b62e46abaa58a4f9ac325cebd09fa7666063eb0a18409cd4728552` |
| `comic_bubble_detector_v4s_int8.onnx` | `5fe9e4f576e49d4e7e8b0e029d6d3cdc252abd4694113e1cae120e62c931ea79` |
| `mobile_sam_image_encoder.onnx` | `580f5fb648ea1062c0aabc26217aed56921985f03f0cbbd852bba81d760cc749` |
| `sam_mask_decoder_single.onnx` | `93915fc7c993ab9d59ab8c9ccd3bce37f7509c81ab4150a74abd4d2abbd8570d` |
