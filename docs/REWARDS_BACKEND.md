# Vídeos premiados do plano gratuito: servidor (Supabase)

Este documento descreve o servidor de recompensas do Lumeo Android, como publicá-lo e como
configurar a verificação no servidor (SSV) do AdMob. **Nada aqui está publicado nem ativo.** O app
de produção não exige vídeos: isso só acontece numa build feita com `rewards=true` em
`~/.lumeo/admob.properties`, depois do checklist do fim deste documento.

## Regras

| Regra | Valor |
|---|---|
| Vídeo por link novo do Google Drive | 1 vídeo assistido até o fim = 1 link |
| Limite mensal de links | **10 por conta**, uma cota única para todo link do Drive: e-books, HQs, mangás e audiolivros (sem cotas por formato) |
| Pasta misturada ou troca de tipo | a pasta paga uma vez ao ser cadastrada, qualquer que seja o tipo; trocar o tipo depois não cobra de novo |
| Janela da cota | **30 dias corridos**: cada link deixa de contar 30 dias depois de cobrado; o aviso de limite mostra a data em que o mais antigo sai |
| Link já importado pela conta | não é cobrado de novo, em nenhum aparelho e em nenhum momento |
| Downloads das pastas pessoais do Drive | 1 vídeo = **2 downloads** de e-books, HQs ou mangás (regra separada; o catálogo Explorar nunca pede vídeo) |
| Audiolivros das pastas pessoais | **por capítulo**: os **3 primeiros capítulos** da conta são grátis; antes do 4º, 1 vídeo (voluntário) libera os **próximos 3**. O saldo é da conta e **segue de uma pasta para a outra** (sobraram 2? valem na pasta seguinte). Nunca no meio de um capítulo: o player para na transição e oferece Assistir vídeo / Seja Premium / Agora não; com a tela bloqueada ou o app em segundo plano, só pausa e pergunta quando a pessoa volta. Voltar ou repetir um capítulo já liberado nunca cobra de novo, em nenhum aparelho. MP3 do próprio aparelho não entram; capítulos já ouvidos no aparelho antes da regra continuam liberados. Substitui a regra "por audiolivro", que não foi publicada (sem cobrança dupla) |
| Arquivos importados do aparelho | sem limite; alternando: 1ª com vídeo, 2ª grátis, 3ª com vídeo...; uma importação local por vez por conta; o arquivo nunca sai do aparelho |
| Importação do aparelho sem internet | os arquivos já importados continuam abrindo offline. A **vez gratuita** pode ser usada offline com uma **autorização de uso único** que o servidor dá ao celular enquanto há conexão (só quando a próxima é a gratuita; uma por conta; da conta que a recebeu; 3 dias para usar e 14 para confirmar). Enquanto ela está com um celular, a próxima importação em outro aparelho pede vídeo: a alternância não se contorna entre aparelhos. Sem autorização, ou quando a importação exige vídeo, o app pede conexão. Autorização não usada a tempo devolve a vez à conta |
| Importação ou download que falha | o crédito volta; o link sai da cota |
| Importação abandonada (app fechado no meio) | o crédito volta sozinho após 2 horas |
| Premium ativo | sem vídeos e sem limite |
| Vídeos iniciados por conta | no máximo 30 por hora |

O crédito de um vídeo **só** vale quando chega o callback assinado do Google (SSV) **do bloco de vídeo
premiado configurado** (`ADMOB_REWARDED_AD_UNIT`). O app nunca decide sozinho: o "ganhou" do SDK no
aparelho não credita nada. O callback é recusado se o segredo estiver ausente, malformado ou for um
bloco de teste do Google, se o callback não trouxer `ad_unit` ou trouxer outro bloco, e também se a
assinatura, o ticket, a conta, a validade ou o uso único da transação não conferirem. Sem um bloco
válido configurado, nenhum vídeo sequer começa (`/start` responde `REWARDS_NOT_CONFIGURED`).

## Arquivos

| Arquivo | O que é |
|---|---|
| `supabase/migrations/202611210001_ad_rewards.sql` | 5 tabelas no esquema privado `premium` (RLS ligado, sem políticas, sem acesso para `anon`/`authenticated`/`service_role`) |
| `supabase/migrations/202611230001_reward_audio_offline.sql` | depende da anterior: tipo `audio`, créditos de áudio e 2 tabelas novas (`reward_audio_chapters`, `reward_local_grants`), com as mesmas proteções |
| `supabase/manual/ad_rewards_rollback.sql` | desfaz a 202611210001 (rode antes a de baixo, se ela foi aplicada) |
| `supabase/manual/reward_audio_offline_rollback.sql` | desfaz só a 202611230001 |
| `supabase/functions/_shared/rewardsService.ts` | regras, rotas e verificação da assinatura do SSV |
| `supabase/functions/rewards/index.ts` | a Edge Function `rewards` |
| `supabase/functions/_shared/accountService.ts` | a exclusão de conta apaga também os registros de recompensa (cada tabela só se existir: funciona antes e depois das migrações) |
| `tests/RewardsBackend.test.ts` | testes com Postgres real em memória (PGlite) e callbacks assinados como o AdMob assina, incluindo falsificação e repetição |
| `tests/OfflineAndAudioRewards.test.ts` | o app (`RewardGate`, `AudiobookAccess`) contra o servidor real em memória: offline, dois aparelhos, audiolivros |

Tabelas: `reward_tickets` (cada vídeo iniciado; `transaction_id` único), `reward_credits`
(créditos não gastos), `reward_links` (cada link da conta, para sempre, com a data em que foi
cobrado), `reward_download_holds` (downloads em andamento), `reward_local_holds` (importação do
aparelho em andamento), `reward_audio_chapters` (cada audiolivro liberado pela conta, para sempre, só o
hash da pasta) e `reward_local_grants` (autorizações offline). Toda escrita de uma conta acontece numa
transação com o mesmo bloqueio por conta usado pelo Premium e pela exclusão de conta.

## Rotas

Todas em `https://rasonfawfsvyfhjkinbp.supabase.co/functions/v1/rewards`.

| Rota | Quem chama | O que faz |
|---|---|---|
| `POST /status` | app (login Firebase) | saldo: créditos, links usados e restantes nos últimos 30 dias, e a data de renovação |
| `POST /start` `{kind}` | app | abre um vídeo: devolve `ticket` e `userTag` (enviados ao AdMob como `custom_data` e `user_id`) |
| `POST /confirm` `{ticket}` | app | se o Google já confirmou esse vídeo |
| `POST /reserve` `{kind, id}` | app | reserva um crédito antes de importar ou baixar (`id` de link = `link:<id da pasta>`; de audiolivro = `audio:<id da pasta do livro>`) |
| `POST /commit` `{id}` | app | deu certo: o crédito é gasto |
| `POST /release` `{id}` | app | falhou: o crédito volta |
| `POST /offline-grant` | app | autorização de uso único para a próxima importação do aparelho, se ela for a gratuita |
| `POST /offline-redeem` `{grant, id}` | app | a autorização foi usada: conta uma vez, só para a mesma conta |
| `POST /offline-release` `{grant}` | app | autorização não usada a tempo: a vez volta para a conta |
| `GET /ssv?...` | servidores do Google | callback do SSV, conferido pela assinatura ECDSA e pelo bloco configurado |

O app chama essas rotas pelo plugin nativo (`LumeoAdsPlugin.serverCall` → `LumeoServer`), com o
token de login do Firebase. Nenhuma chave vai no APK.

## Publicação (não executada; precisa da sua autorização)

1. **Conferência somente leitura** no SQL Editor: `supabase/manual/premium_preflight_readonly.sql`
   (esquema `premium`, tabelas do Premium) e se `premium.reward_tickets` já existe
   (`select to_regclass('premium.reward_tickets');`).
2. **Migrações**, cada uma sozinha, numa transação, pelo SQL Editor (como a do Premium), nesta ordem:
   `202611210001_ad_rewards.sql` e depois `202611230001_reward_audio_offline.sql`. Cada uma se recusa
   a rodar se a anterior faltar ou se as suas tabelas já existirem.
3. **Segredo novo** (os outros já existem para o Premium), **obrigatório**:
   `ADMOB_REWARDED_AD_UNIT=ca-app-pub-4093…/4648493226` (o ID completo do bloco de vídeo premiado).
   Sem ele, ou com um valor inválido ou de teste, nenhum vídeo começa e nada é creditado.
4. **Função**:
   `npx supabase@2.118.0 functions deploy rewards --project-ref rasonfawfsvyfhjkinbp --no-verify-jwt --use-api`
   (`--no-verify-jwt` é obrigatório: o login é do Firebase e o callback do Google não tem login.)

Para desfazer: `supabase functions delete rewards` e o rollback SQL.

## Configurar o SSV no AdMob

No console do AdMob: **Apps → Lumeo → Blocos de anúncios → o bloco de vídeo premiado
(…/4648493226) → Configurações avançadas → Verificação do lado do servidor**.

1. Marque a verificação do lado do servidor.
2. URL de callback: `https://rasonfawfsvyfhjkinbp.supabase.co/functions/v1/rewards/ssv`
3. Não é preciso informar ID de usuário nem dados personalizados no console: o app envia os dois
   em cada vídeo (`ServerSideVerificationOptions`).
4. Use **Verificar URL**: o Google manda um callback de teste assinado. A resposta esperada é
   `200` com `{"ok":true,"credited":false}` (o ticket do teste não existe, então nada é creditado).
   Qualquer outra resposta, por exemplo `403`, indica que a função não está no ar ou que a
   assinatura não foi aceita: não siga adiante.
5. Salve. O Google pode levar alguns minutos para começar a usar a URL.

## Checklist antes de ligar a regra em produção

- [ ] As duas migrações aplicadas e conferidas (7 tabelas `reward_*` em `premium`, RLS ligado).
- [ ] Função `rewards` publicada; `POST /status` com login responde o saldo.
- [ ] SSV configurado e **Verificar URL** respondendo `200`.
- [ ] Teste com aparelho de teste registrado (APK de teste com `testDeviceIds`, **sem**
      `-PlumeoRewardDiagnostic`, contra o servidor real): vídeo até o fim → o callback chega → o link
      importa; vídeo fechado antes → nada; 10º e 11º link; 2 downloads por vídeo; 3 audiolivros grátis e
      o 4º com vídeo; importações do aparelho alternadas; a vez gratuita offline (modo avião) e a
      confirmação ao voltar; outro aparelho da mesma conta não paga de novo; conta Premium sem vídeo.
- [ ] Política de Privacidade e declarações da Play (ID de publicidade, anúncios premiados) revistas.
- [ ] Só então: `rewards=true` e `rewardedId` em `~/.lumeo/admob.properties` e uma build nova.

## O APK de teste (pré-visualização)

Um APK feito com `-PlumeoRewardDiagnostic=true` (o Gradle recusa isso num AAB) traz:

- a tela isolada de diagnóstico do vídeo (`adb shell am start -n com.lumeo.reader/.RewardedDiagnosticActivity --es mode success|fail`);
- a **pré-visualização das regras no aparelho** (`src/monetization/PreviewRewardServer.ts`): o
  fluxo real de importação de links com o vídeo de teste do Google, mas com as regras guardadas no
  celular e o crédito dado pelo próprio SDK. Serve para ver as telas e o fluxo; **não é segurança**
  e nunca entra numa build de loja.

## Anúncios em áudio (Google IMA SDK): viabilidade, sem implementação

Pedido: avaliar anúncios de áudio com o Google IMA SDK. Nada foi implementado; os downloads usam
vídeos premiados.

- **O IMA SDK não é o AdMob.** O IMA busca anúncios por tags VAST/VMAP, que vêm do **Google Ad
  Manager** (ou de outra rede com tags VAST). A conta AdMob atual e seus blocos (banner, vídeo
  premiado) não servem para o IMA. Seria preciso uma conta Ad Manager aprovada e com inventário de
  **áudio**, o que depende do Google e de volume de audiência. Isso precisa ser confirmado com o
  Google antes de qualquer trabalho.
- **Integração técnica possível.** O player nativo do Lumeo usa Media3/ExoPlayer
  (`AudiobookPlaybackService`), e o Media3 tem a extensão oficial de IMA (`media3-exoplayer-ima`)
  para anúncios antes ou entre faixas. Isso exigiria mexer no player de áudio, o que nesta etapa
  está proibido. Antes de implementar, também é preciso confirmar o comportamento com a tela
  desligada ou o app em segundo plano.
- **Não é um anúncio premiado.** Anúncios de áudio não têm "assista até o fim e ganhe": não há
  confirmação assinada como o SSV. Não serviriam para liberar downloads com segurança.
- **Políticas.** Anúncio de áudio interrompendo um audiolivro tem regras próprias de frequência e
  de exibição. Também seria preciso atualizar a Política de Privacidade e as declarações da Play.

**Recomendação:** manter os vídeos premiados para liberar downloads. Só reavaliar áudio se houver
uma conta Ad Manager com inventário de áudio aprovado, numa etapa separada que inclua mudanças no
player.

## Audiolivros: como a regra conta (decidido em 2026-11-23, por capítulo)

O áudio das pastas pessoais toca capítulo a capítulo, e o player nativo avança sozinho, inclusive com
a tela bloqueada. Por isso a regra é aplicada **nas transições**, nunca durante um capítulo:

- **A unidade:** o capítulo (o arquivo de áudio no Drive; só o hash do id dele vai ao servidor).
- **O saldo:** 3 capítulos grátis por conta; depois, cada vídeo libera mais 3. O saldo é da conta, não
  da pasta: o que sobrou continua na próxima pasta.
- **Como o player respeita isso:** ele entrega ao player nativo só os capítulos que podem tocar em
  sequência (os já liberados mais o saldo; `AudiobookAccess.playable`). Cada capítulo alcançado sozinho
  dentro disso é liberado sem perguntar (`claim`). No fim dessa fila o player para, na transição, e
  oferece o vídeo (`open`). Com o app fora da tela nada é mostrado: pergunta quando a pessoa volta.
- **Nunca cobra de novo:** capítulo já liberado (voltar, repetir, outro aparelho) passa direto.
- **Fora da regra:** MP3 do próprio aparelho e capítulos com progresso salvo de antes da regra.
- **Premium ou build sem `rewards=true`:** sem limite nenhum.
- **Teste:** só no APK de pré-visualização (`-PlumeoRewardDiagnostic=true`) até a função `rewards`
  estar publicada e validada; o servidor de pré-visualização (`PreviewRewardServer`) aplica a mesma regra.
