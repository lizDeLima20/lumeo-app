# Lumeo Android na Google Play

Pacote: `com.lumeo.reader` · `minSdk` 23 · `targetSdk`/`compileSdk` 36 (exigido para apps novos desde 31/08/2026).

## Assinatura

| Chave | Arquivo (fora do repositório) | Uso |
|---|---|---|
| Assinatura do app (release) | `~/.lumeo/release/lumeo-release.jks`, alias `lumeo-release`, SHA-256 `C3:CA:94:DF:8A:18:01:BC:19:80:AB:84:D3:86:22:E8:25:B0:F6:A1:B9:8D:21:B9:8C:73:8B:20:D5:D3:4E:63` | APK da Hotmart (`npm run android:release`) e, via Play App Signing, os downloads da Play |
| Upload | `~/.lumeo/upload/lumeo-upload.jks`, alias `lumeo-upload`, SHA-256 `03:40:5C:AE:44:9E:54:4B:17:8D:E5:BB:67:39:29:7A:0E:AD:4D:F3:B8:F8:81:4D:02:87:F2:21:FE:C8:B0:26` | Só para enviar o AAB (`npm run android:bundle`) |

- Faça backup das duas pastas (`~/.lumeo/release` e `~/.lumeo/upload`) em dois lugares offline. Sem a chave de release não há como atualizar o APK fora da Play.
- O Firebase (`lumeo-leitor`) já tem o SHA-1 da chave de release (`01:B6:3C:5F…`). Como a Play assina com a mesma chave, o login com Google funciona nas instalações da Play sem outro cadastro.

## O que já está no código

- AAB assinado com a chave de upload: `npm run android:bundle` → `~/Downloads/Lumeo-PlayStore-v<versionName>-<versionCode>.aab` (confere o certificado; nunca substitui um AAB existente — cada envio à Play precisa de um `versionCode` maior).
- Anúncios (AdMob + consentimento UMP): plugin `LumeoAdsPlugin`, `src/monetization/AdsController.ts`. Banner adaptativo só em Início, Biblioteca e Explorar; nunca no leitor, audiolivros ou configurações; nunca com Premium.
  - Debug: IDs oficiais de teste do Google.
  - Release: IDs reais em `~/.lumeo/admob.properties` (`appId=`, `bannerId=`, `enabled=true`). Sem esse arquivo, o release sai sem anúncios.
- Play Billing 9.1.0: plugin `LumeoBillingPlugin`, `src/monetization/PremiumManager.ts`, tela `PremiumView` (rota `premium`, item "Lumeo Premium" no menu). Preços vêm do Play, no país de cobrança de quem compra; nada de preço no código.
- À venda: **só o Premium anual** (`lumeo_premium`, plano base `annual`). Mensal e vitalício continuam suportados (compra, restauração, servidor), mas fora da tela: para voltar a vendê-los, basta incluí-los em `visiblePlans` (`src/monetization/MonetizationConfig.ts`).
- Regras do Premium (decididas no servidor, `functions/src/entitlement.ts`):
  - Ativo, em carência ou **cancelado dentro do período pago** → Premium, sem anúncios, até a data de expiração.
  - Expirado, suspenso, pausado, revogado ou reembolsado → plano gratuito, com anúncios (se os anúncios reais estiverem ligados).
  - Sem conexão, o app usa a última resposta do servidor, mas uma assinatura que passou da data volta ao gratuito até o servidor confirmar a renovação.
  - Compradores da Hotmart: Premium sem prazo, independente do Play.
- Backend (Firebase, sem deploy feito): `functions/` (`verifyPlayPurchase`, `getEntitlement`, `playBillingNotifications`, `hotmartWebhook`), `firestore.rules`, `firebase.json`, `.firebaserc`.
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
- Premium é concedido quando o comprador entra no app com a **mesma conta Google/e-mail** da compra (e-mail verificado). Compras antigas: reenviar os eventos pela Hotmart ou importar a lista de compradores (pedir antes).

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
  - Preço base: **US$ 9,99/ano** nos Estados Unidos.
  - **Brasil: R$ 25,00/ano** (preço próprio em BRL). O Console converte US$ 9,99 automaticamente para os outros países; edite o Brasil à mão. O preço no Brasil já inclui impostos.
  - Revise os demais países (o Console usa a conversão de US$ 9,99) ou restrinja a distribuição.
  - Sem oferta de entrada ou teste grátis por enquanto (o app mostra o preço do plano base).
  - Não crie o plano `monthly` nem o produto `lumeo_premium_lifetime` agora. Se já existirem, deixe-os inativos.
  - Período de carência e retenção de conta: manter os padrões do Console (o servidor já trata carência como Premium e retenção como gratuito).
- [ ] Notificações em tempo real: tópico `projects/lumeo-leitor/topics/play-billing`.
- [ ] Usuários e permissões: convidar a conta de serviço das funções com "Ver dados financeiros" e "Gerenciar pedidos e assinaturas".

**AdMob**
- [ ] Criar o app no AdMob vinculado ao `com.lumeo.reader` e um bloco de banner adaptativo.
- [ ] Mensagem de consentimento GDPR (e, se aplicável, estados dos EUA) no "Privacidade e mensagens".
- [ ] `app-ads.txt` no site do desenvolvedor.
- [ ] Só depois da validação: preencher `~/.lumeo/admob.properties` com `enabled=true`.

**Testes**
- [ ] Faixa de teste interno com o AAB; testadores de licença (compras de teste sem cobrança).
- [ ] Contas pessoais criadas depois de nov/2023: teste fechado com 12 testadores por 14 dias antes da produção.
- [ ] Testar com testadores de licença (as renovações anuais de teste duram minutos): compra anual, preço exibido numa conta BR e numa US, restauração, cancelamento (Premium continua até o fim), expiração (anúncios de teste voltam), reembolso/revogação (volta ao gratuito), compra pendente e um comprador da Hotmart (continua Premium).
