# Servidor do Premium e da exclusão de conta (Supabase)

O Premium do Lumeo Android (Google Play) e a exclusão de conta rodam nas **Edge Functions do projeto Supabase existente**, `livro lumeo` (`rasonfawfsvyfhjkinbp`), no plano Free.
Não usam Firebase Blaze, Cloud Functions, Firestore nem a BFF da Vercel. A BFF e as funções dela continuam como estão.

**Situação observada em 2026-11-23** (pedidos sem login aos endereços públicos, nada alterado): as
funções `premium`, `account` e `account-admin` **estão publicadas** (respondem pedindo login ou o segredo
de operador). Migração, segredos e agendamento (`pg_cron`) não podem ser vistos de fora: conferir com
`supabase/manual/premium_preflight_readonly.sql` antes de qualquer teste de compra. Qualquer nova
publicação só entra com autorização explícita.

## O que existe no código

| Parte | Onde |
|---|---|
| Funções | `supabase/functions/premium` (`/health`, `/verify`, `/restore`, `/entitlement`, `/cron`)<br>`supabase/functions/account` (`/deletion`, `/deletion-status`)<br>`supabase/functions/account-admin` (operador) |
| Regras do Premium | `supabase/functions/_shared/entitlement.ts`: cópia literal de `functions/src/entitlement.ts`, conferida por teste |
| Tabelas | `supabase/migrations/202611020001_premium_backend.sql`: esquema privado `premium`, com RLS ligado, sem políticas e sem acesso de `anon`/`authenticated` |
| App | `LumeoServer.java`: HTTPS com o token do Firebase<br>`LumeoBillingPlugin.java` e `FirebaseAccountPlugin.java`: chamadas novas<br>Endereço em `android/app/build.gradle` (`LUMEO_PREMIUM_API_URL`) |
| Operador | `scripts/premium-account-deletion.mjs` |
| Testes | `tests/PremiumBackend*.test.ts`: Postgres real em memória (PGlite) com a migração, Google Play e Firebase simulados<br>`tests/PremiumPurchaseGate.test.ts`<br>`PremiumOfferRulesTest.java` |

## Como funciona

**Login.** O app manda o token de login do Firebase, e a função o confere sozinha:

- assinatura RS256 com as chaves públicas do Google;
- `aud`/`iss` do projeto `lumeo-leitor`;
- validade.

O APK não leva chave nenhuma. A integração "third-party auth" do Supabase não é usada, porque exigiria Cloud Functions.

**Compra.** `/verify`:

1. lê a assinatura na Google Play Developer API (`subscriptionsv2.get`);
2. confere produto e dono (`obfuscatedExternalAccountId` = marca da conta);
3. liga o token à conta: um token pertence a uma conta só;
4. grava;
5. confirma a compra (*acknowledge*).

Se a confirmação falhar, a pessoa mantém o Premium. O app reenvia toda compra não confirmada a cada abertura, e a tarefa diária também tenta, antes do reembolso automático da Play em 3 dias.

**Estado.** `/entitlement` responde com as regras de `entitlement.ts`:

| Situação | Resultado |
|---|---|
| Ativa, em carência, ou cancelada dentro do prazo | Premium |
| Suspensa, pendente ou vencida | Plano gratuito |

A Play é consultada de novo sempre que a conta está sem Premium, e uma vez por dia quando tem Premium da Play. Se a Play estiver fora do ar, vale a resposta guardada.

**Reembolso e renovação.** A tarefa diária (`/cron`, agendada pelo `pg_cron`) cuida de dois casos:

- lê as compras anuladas (`voidedpurchases.list`) e relê cada uma na Play;
- relê as assinaturas que vencem em até 1 dia ou ainda não foram confirmadas.

Sem Pub/Sub, ou seja, sem faturamento no Google Cloud, reembolsos chegam em até 24 h, ou na hora em que o app consulta.

**Compras bloqueadas.**

- `/health` só libera com o interruptor `premium.settings.purchases_enabled` ligado e a credencial da Play aceita.
- A tela Premium e o plugin nativo não vendem sem essa resposta (tempo-limite de 5 s).
- Quem já é Premium não é afetado. Uma falha do servidor nunca vira plano gratuito.
- Uma assinatura já confirmada que vence durante uma queda do servidor continua por até 7 dias, se a Play no aparelho mostrar a mesma compra renovando.

**Hotmart.** Fica preservada. A tabela `premium.hotmart_buyers` é lida como a `hotmartBuyers` do Firebase (mesmo e-mail verificado, um pedido aprovado basta). Ela nasce vazia: sem webhook e sem importação.

> Antes de ligar anúncios reais, decida como carregar os compradores antigos.

**Exclusão de conta.** Segue o desenho de `docs/ACCOUNT_DELETION.md`:

1. o app registra o pedido, exigindo login confirmado com o Google nos últimos 5 minutos, e-mail verificado e conta não revogada;
2. o operador revisa e aprova, família por família;
3. `account-admin/execute` apaga numa transação, mantendo as travas, e depois apaga o usuário do Firebase Authentication;
4. uma falha no Firebase é retomada sem mexer de novo nos dados.

## Configurações manuais

Não envie chaves ou senhas pelo chat. Grave-as você mesmo nos painéis.

### Google Cloud (sem vincular faturamento)

A Play usa o projeto `lumeo-android-511511`. O login do app é do Firebase `lumeo-leitor`, que as funções conferem: `FIREBASE_PROJECT_ID`, padrão `lumeo-leitor`.

1. **API.** Em APIs e serviços > Biblioteca, ative a **Google Play Android Developer API**. Se pedir faturamento, pare.
2. **Conta de serviço da Play** (feito: `lumeo-play-verifier@lumeo-android-511511.iam.gserviceaccount.com`). Ela fica **sem papéis**. Em Chaves > Adicionar chave > JSON, baixe a chave. Ela vai para o segredo `PLAY_SERVICE_ACCOUNT_JSON`. Apague o arquivo depois.
3. **Conta de serviço da exclusão.** O papel *Administrador do Firebase Authentication* precisa estar no IAM do projeto do Firebase, **`lumeo-leitor`**: é lá que estão os usuários. Crie a `lumeo-account-admin` nesse projeto com **apenas** esse papel. A chave JSON vai para o segredo `FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON`. Apague o arquivo depois.
4. **O que não criar.** Não crie Pub/Sub nem faturamento.

### Play Console

1. **Permissões** (feito). Em Usuários e permissões > Convidar, use `lumeo-play-verifier@lumeo-android-511511.iam.gserviceaccount.com`. Dê permissões só no app Lumeo:
   - *Ver informações do app*;
   - *Ver dados financeiros, pedidos e respostas da pesquisa de cancelamento*;
   - *Gerenciar pedidos e assinaturas*.

   Pode levar 24–36 h para valer.
2. **Testadores de licença.** Em Configurações > Teste de licença, inclua os Gmails com `RESPOND_NORMALLY`.
3. **Plano `annual`.** Mantenha-o **desativado** (não arquivado) até o servidor estar testado.
4. **Notificações em tempo real.** Deixe-as desligadas.

### Supabase (projeto `rasonfawfsvyfhjkinbp`)

1. **Segredos** (Edge Functions > Secrets):

   | Segredo | Valor |
   |---|---|
   | `PLAY_SERVICE_ACCOUNT_JSON` | Chave JSON da `lumeo-play-verifier` |
   | `FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON` | Chave JSON da `lumeo-account-admin` |
   | `PREMIUM_CRON_SECRET` | Valor aleatório de 40+ caracteres |
   | `ACCOUNT_ADMIN_SECRET` | Outro valor aleatório de 40+ caracteres, só para o operador |
   | `FIREBASE_PROJECT_ID` | Opcional; padrão `lumeo-leitor` |
   | `PLAY_PACKAGE_NAME` | Opcional; padrão `com.lumeo.reader` |

   `SUPABASE_DB_URL` já vem do Supabase.
2. **Extensões** (Database > Extensions): ative `pg_cron` e `pg_net`.
3. **Vault** (Database > Vault): crie o segredo `premium_cron_secret` com o mesmo valor de `PREMIUM_CRON_SECRET`.
4. **Data API.** Não exponha o esquema `premium`: deixe só os que já estão lá.

### Publicação (só com autorização)

**Nunca use `supabase db push` neste projeto.** O banco remoto não tem histórico de migrações e não bate com a pasta `supabase/migrations`, que é do Lumeo web. O push reaplicaria migrações do web e gravaria dados dele.

**1. Conferência (somente leitura).** No SQL Editor, rode `supabase/manual/premium_preflight_readonly.sql`. Precisa mostrar:

- `premium_schema_exists: false`;
- `pg_cron` e `pg_net` disponíveis;
- o esquema `premium` fora de `api_exposed_schemas`.

**2. Migração isolada.** No SQL Editor, cole `begin;`, depois o conteúdo inteiro de `supabase/migrations/202611020001_premium_backend.sql`, depois `commit;`. Rode uma vez. A migração:

- só cria o esquema `premium`;
- nasce com as vendas fechadas (`purchases_enabled = false`);
- para sem mudar nada se o esquema já existir.

Se algo falhar no meio, a transação desfaz tudo. Rode de novo a conferência: `premium_schema_exists` precisa estar `true`.

**3. Recuperação.** Para desfazer, use `supabase/manual/premium_rollback.sql`. Ele remove o agendamento e o esquema `premium`, e só isso.

> Depois de existirem compras reais, a recuperação apaga os vínculos (o plano Free não tem backup). Prefira os interruptores: `purchases_enabled = false` e o plano `annual` desativado.

**4. Funções.** Não há Docker aqui, então o empacotamento é feito no servidor (`--use-api`). Nunca use `--prune`.

```
npx supabase@2.118.0 functions deploy premium --project-ref rasonfawfsvyfhjkinbp --no-verify-jwt --use-api
npx supabase@2.118.0 functions deploy account --project-ref rasonfawfsvyfhjkinbp --no-verify-jwt --use-api
npx supabase@2.118.0 functions deploy account-admin --project-ref rasonfawfsvyfhjkinbp --no-verify-jwt --use-api
```

`--no-verify-jwt` é obrigatório: o login do Lumeo é do Firebase, e as funções o conferem sozinhas.

Para retirar uma função: `functions delete <nome>`. O app passa a ver o servidor como indisponível: não vende e mantém o Premium guardado.

Depois, no SQL Editor, agende a tarefa diária. O segredo vem do Vault e não fica no SQL:

```sql
select cron.schedule('lumeo-premium-daily', '17 6 * * *', $$
  select net.http_post(
    url := 'https://rasonfawfsvyfhjkinbp.supabase.co/functions/v1/premium/cron',
    headers := jsonb_build_object('content-type', 'application/json',
      'x-lumeo-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'premium_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
$$);
```

**Interruptores de venda (sem deploy):**

| Para | SQL |
|---|---|
| Liberar só contas de teste (UIDs do Firebase) | `update premium.settings set value = '["UID1","UID2"]'::jsonb where key = 'purchase_testers';` |
| Abrir para todos, depois da validação | `update premium.settings set value = 'true'::jsonb where key = 'purchases_enabled';` |
| Fechar de novo | `update premium.settings set value = 'false'::jsonb where key = 'purchases_enabled';` |

Nenhum deles mexe no Premium de quem já tem. A confirmação de compras já feitas nunca é bloqueada.

## Ordem segura de entrada

Durante toda a validação, as vendas ficam fechadas por três travas: `purchases_enabled = false`, a lista `purchase_testers` só com testadores e o plano `annual` desativado até a etapa 5.

1. Configurações manuais acima, mais a conferência somente leitura.
2. Migração isolada, segredos e funções publicadas. Testes sem compra:
   - sem login → 401;
   - `/health` com conta comum → `PAUSED`;
   - `/entitlement` → plano gratuito;
   - `/cron` com o segredo → contagens zeradas;
   - `deletion-status` → `none`.
3. Agendar a tarefa diária e confirmar a primeira execução em `premium.cron_runs`.
4. AAB com o app novo no teste fechado (com autorização). O app só vende se o `/health` permitir.
5. Pôr os UIDs dos testadores de licença em `purchase_testers` e reativar o plano `annual`. Os outros testadores continuam vendo "assinaturas temporariamente indisponíveis".
6. Testes com testadores de licença:
   - compra → Premium em segundos;
   - confirmação: o pedido não é reembolsado depois de 5 min;
   - cancelamento: Premium até o fim;
   - renovação: o plano anual de teste renova a cada 30 min;
   - reembolso pela Console → sai em até 24 h, ou na hora ao abrir o app;
   - reinstalação e outro aparelho;
   - outra conta do Lumeo com a mesma compra → recusada;
   - `purchases_enabled` desligado no meio → o Premium continua;
   - exclusão de conta com uma conta descartável.
7. Só então `purchases_enabled = true`, e esvaziar `purchase_testers`.
8. Cadastrar `https://lumeo-livros.vercel.app/excluir-conta` em Segurança dos dados, depois de testar a exclusão.

### Conferência da Google Play (somente leitura, com autorização)

O script usa o mesmo código das funções. Ele obtém o token, lê a assinatura `lumeo_premium` e o plano `annual`, e testa as duas permissões necessárias. Não compra, não altera nem confirma nada, e imprime só estados.

```
LUMEO_PLAY_KEY_FILE=/caminho/fora/do/repositorio/chave.json npx tsx scripts/premium-play-check.ts
```

Depois de gravar a chave no Supabase, apague o arquivo baixado: ele dá acesso aos pedidos do app.

## Custos e limites

R$ 0: Supabase Free, Developer API gratuita e Firebase Auth no plano gratuito.

Limites do Free que importam:

- 500 mil chamadas de função por mês;
- banco de 500 MB;
- sem backups automáticos;
- pausa após 1 semana sem uso.

Com o projeto pausado:

- o app não vende;
- quem já é Premium continua com a última resposta;
- você reativa no painel.

## Testes

```
npm run typecheck:functions
npx tsx --test tests/PremiumBackend*.test.ts tests/PremiumPurchaseGate.test.ts
```

O Deno não está instalado nesta máquina, então as funções são verificadas com o TypeScript do projeto e executadas no Node. As APIs usadas existem nos dois ambientes.
