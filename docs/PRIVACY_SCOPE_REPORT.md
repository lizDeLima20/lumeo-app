# Relatório de origem das alterações — 31/10/2026

## Estado e limite atual

O trabalho de funcionalidades foi interrompido. O escopo atual é somente a política pública `/privacy`.

**As alterações anteriores fora do escopo ainda existem na árvore local. Não foram removidas nem revertidas nesta correção. Não afirmar que o aplicativo foi restaurado.** Nenhum pedido de exclusão foi executado contra conta real ou Firebase de produção; não houve commit, push, deploy, APK ou AAB nestas etapas.

A atribuição abaixo usa as chamadas de edição desta conversa e os estados Git lidos antes das alterações. O diff contra HEAD inclui mudanças preexistentes e não comprova autoria exclusiva de arquivos inteiros.

## Minhas alterações anteriores fora do escopo atual

| Arquivo existente | Minha alteração identificada | Cuidado de origem |
|---|---|---|
| `src/core/App.ts` | Inicialização por namespace, ajustes de player/Drive/preferências, consulta de pedido e limpeza local | Já estava modificado; não reverter inteiro |
| `src/services/FirebaseAccount.ts` | Campo `deletionPending` | Trecho localizado meu |
| `src/services/IndexedDbService.ts` | Método `destroy()` | Trecho localizado meu |
| `src/services/StorageService.ts` | Prefixo opcional por namespace | Trecho localizado meu |
| `src/views/SettingsView.ts` | Integração de painel de exclusão | Trechos localizados meus |
| `src/audiobooks/AudiobookPlayer.ts` | Desligamento de listener nativo e descarte do player ao trocar armazenamento | Já tinha mudanças de áudio de outro trabalho |
| `src/i18n/PrivacyPolicyContent.ts` | Contato/nome público e pendências em etapas anteriores; depois descrições de solicitação/exclusão nos quatro idiomas | Já tinha mudanças MP3/AdMob; não editado nesta correção |
| `android/app/src/main/java/com/lumeo/reader/FirebaseAccountPlugin.java` | Confirmação Google, solicitação/status, marca local e limpeza coordenada | Trechos identificados pelas edições desta conversa |
| `android/app/src/main/java/com/lumeo/reader/AudiobookMedia.java` | Cache/posições por namespace e fechamento do índice/cache | Já estava modificado |
| `android/app/src/main/java/com/lumeo/reader/AudiobookPlaybackService.java` | Sinalização de encerramento do serviço/escritor | Já estava modificado |
| `android/app/src/main/java/com/lumeo/reader/NativeAudiobookPlugin.java` | Inicialização adiada, bloqueio por conta e checagem de arquivos privados | Já estava modificado |
| `android/app/src/main/java/com/lumeo/reader/LocalAudioPlugin.java` | Namespace, checagens e lock de importação | Já existia não rastreado; não removê-lo inteiro |
| `functions/src/index.ts` | Integração da exclusão e guardas transacionais nos writers/webhooks | Já tinha mudanças de monetização; não reverter inteiro |
| `functions/package.json` | Comando `test:deletion` | Trecho localizado meu |
| `tests/FirebaseAccountGate.test.ts` | Expectativa de namespace por UID | Trechos localizados meus |
| `vercel.json` | Regras `/delete-account` e `/delete-account/` | Minhas; fora do escopo. As duas regras `/privacy` são da preparação da política. Arquivo intocado nesta correção |

### Arquivos novos criados por mim no trabalho interrompido

- `android/app/src/main/java/com/lumeo/reader/AccountAudioDatabase.java`
- `android/app/src/main/java/com/lumeo/reader/AccountPrivateData.java`
- `android/app/src/test/java/com/lumeo/reader/AccountPrivateDataTest.java`
- `functions/src/accountDeletion.ts`
- `functions/src/accountDeletionPolicy.ts`
- `functions/scripts/review-account-deletion.mjs`
- `functions/test/accountDeletionBackend.test.mjs`
- `functions/test/accountDeletionPolicy.test.ts`
- `src/services/AccountDeletion.ts`
- `src/views/AccountDeletionPanel.ts`
- `src/i18n/AccountDeletionCopy.ts`
- `tests/AccountDeletion.test.ts`
- `scripts/public-account-deletion.ts`
- `public/delete-account.html`
- `docs/ACCOUNT_DELETION.md`

Esses arquivos continuam presentes e não fazem parte da entrega atual.

### Mistura anterior na preparação da página

Na etapa anterior, alterei os geradores `scripts/build-public-privacy.ts`, `scripts/prepare-public-privacy.ts`, o rodapé de `scripts/public-privacy.ts`, `tests/PublicPrivacy.test.ts` e `docs/PRIVACY_PUBLICATION.md` para incluir exclusão. Nesta correção, esses arquivos da página foram ajustados para somente privacidade.

O pacote antigo `artifacts/privacy-publication/` continua preservado, mas **não deve ser usado**. O novo pacote isolado é `artifacts/privacy-only-publication/`.

Antes da restrição atual, executei Java/JUnit, typechecks, testes Node simulados e build web em `/tmp/lumeo-account-deletion-web-build-20261031`. Geraram saídas locais ignoradas pelo Git (`functions/lib`, classes/relatórios Gradle e diretório temporário), sem excluir dados reais ou gerar APK/AAB. Não foram repetidos nesta correção da política.

## Outras alterações observadas, sem atribuição indevida

Os caminhos abaixo já estavam alterados/não rastreados, ou surgiram concorrentemente sem edições minhas. Não foram incluídos na entrega nem revertidos:

- `android/app/build.gradle`, `LumeoAdsPlugin.java`, `MainActivity.java`, `LocalAudioStore.java`, `Mp3Format.java`, seus testes/recursos, `NativeAudiobookPluginTest.java` e `android/app/src/main/assets/`;
- `functions/legacy/monetization.ts` (arquivado, regras antigas do Firebase, não publicado) e `functions/test/monetization.test.ts`; as regras em vigor estão em `supabase/functions/_shared/rewardsService.ts`;
- `docs/GOOGLE_PLAY.md`, `public/ocr/manifest.json`;
- mudanças comerciais de `pagina-de-vendas/`: HTML/CSS/JS/scripts HQs, artes US e diretórios de perfil/artefatos;
- `src/audiobooks/AudiobookLibrary.ts`, `src/audiobooks/LocalAudioLibrary.ts`, `src/components/LongPress.ts`;
- `src/i18n/locales/pt-PT.ts`, `src/i18n/locales/screens.ts`;
- `src/monetization/AdsController.ts`, `MonetizationConfig.ts`, `NativeMonetization.ts`, `ReaderAdSlot.ts`, `RewardGate.ts`;
- `src/views/AudiobooksView.ts`, `BookImportView.ts`, `ComicReaderView.ts`, `PersonalDriveLibraryView.ts`, `ReaderView.ts`, `AudiobookDeleteDialog.ts`, `RewardPrompts.ts`;
- `src/styles/home.css`, `tests/AudiobookNativePlayer.test.ts`, `Locales.test.ts`, `Monetization.test.ts`, `LocalAudio.test.ts`, `RewardGate.test.ts`, `tests/layout/`;
- `scripts/check-ads-layout.mjs`, `scripts/check-local-audio-ui.mjs`, `tools/` e artefatos preexistentes.

`package.json` tem mudanças mistas: adicionei anteriormente `privacy:build`, `privacy:prepare` e geração da política no build web. `test:ads-layout`/`test:audio-ui` são de outros trabalhos. O arquivo ficou intocado nesta correção.

Não foi possível identificar o nome do outro agente/autor em todos os casos. Arquivo não rastreado não foi tratado como descartável.

## Arquivos editados nesta correção restrita

- `scripts/public-privacy-content.ts`: texto web isolado baseado na política Android revista, sem promessas de funcionalidades não aprovadas;
- `scripts/public-privacy.ts`: HTML, nome público e link oficial de contato;
- `scripts/build-public-privacy.ts`: gera só `public/privacy.html`;
- `scripts/prepare-public-privacy.ts`: gera só o pacote isolado;
- `public/privacy.html`;
- `tests/PublicPrivacy.test.ts`;
- `docs/PRIVACY_PUBLICATION.md` e este relatório;
- quatro arquivos de `artifacts/privacy-only-publication/`.

Nenhuma edição desta correção em `src/`, `android/`, `functions/`, `vercel.json`, `package.json` ou configurações Firebase. Assinaturas SHA-256 de 31 arquivos críticos foram registradas antes da correção para comparação final. Eventual remoção das alterações anteriores é uma tarefa separada e deve limitar-se aos meus trechos, com conferência de origem e autorização para mexer no aplicativo.

## Resultado das verificações desta correção

- 6 testes de `tests/PublicPrivacy.test.ts` aprovados: conteúdo, ausência de promessas não aprovadas, contato, pacote isolado, escape HTML e preservação das regras gerais existentes.
- SHA-256 dos 31 arquivos críticos: nenhum mudou durante esta correção.
- Pacote isolado: exatamente os quatro arquivos permitidos; HTML idêntico ao preparado em `public/privacy.html`; hash conferido; sem página ou regra de exclusão.
- Verificação de whitespace dos arquivos da página: sem aviso.
- Não houve teste visual em navegador nesta correção. Não houve execução de funcionalidades do aplicativo/backend, commit, push, deploy, APK ou AAB.
