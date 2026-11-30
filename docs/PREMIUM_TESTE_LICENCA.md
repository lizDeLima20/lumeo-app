# Teste do Premium anual com testador de licença (sem cobrança real)

Roteiro para provar a compra, a ativação, o fim dos vídeos obrigatórios e dos limites (os banners continuam), a restauração, o cancelamento e o
reembolso do **Lumeo Premium anual** (`lumeo_premium`, plano base `annual`, `P1Y`) sem pagar nada.
Nada aqui altera preço, produto ou código. Preço de referência no Brasil: **R$ 25,00/ano**, definido
só na Play Console (o app mostra o `getFormattedPrice()` que a Play devolve).

## 0. Antes de começar (somente leitura)

- [ ] **Servidor do Premium no ar.** A função `premium` responde (conferido de fora em 2026-11-23).
      Conferir no SQL Editor, com `supabase/manual/premium_preflight_readonly.sql`, que o esquema
      `premium` e as suas tabelas existem.
- [ ] **Segredos da função `premium`** (Edge Functions → Secrets, só os nomes): `PLAY_SERVICE_ACCOUNT_JSON`,
      `PLAY_PACKAGE_NAME` (= `com.lumeo.reader`), `FIREBASE_PROJECT_ID`, `PREMIUM_CRON_SECRET`.
- [ ] **Conta de serviço** `lumeo-play-verifier@…` convidada na Play Console com "Ver dados financeiros"
      e "Gerenciar pedidos e assinaturas".
- [ ] **Tarefa diária** (`pg_cron`, `lumeo-premium-daily`) agendada: é ela que tira o Premium de compras
      reembolsadas (sem Pub/Sub, em até 24 h).
- [ ] **Na Play Console, a assinatura `lumeo_premium`** com **um** plano base ativo, `annual`, 1 ano,
      renovação automática, sem oferta de entrada; preço do Brasil conferido.

## 1. Testador de licença

1. Play Console → **Configuração → Teste de licença**: incluir a conta Google usada no Phoenix, com
   resposta **LICENSED**.
2. Play Console → **Teste → Teste interno**: criar ou usar a faixa, incluir a mesma conta na lista de
   testadores e abrir o **link de aceite** no Phoenix com essa conta.
3. Enviar um **AAB** à faixa interna, com `versionCode` maior que o último enviado (hoje o código
   está em `1.3 (10)`). O AAB é gerado só com autorização e com o `~/.lumeo/admob.properties` de
   produção; o Gradle recusa testDeviceIds, IDs de teste e o diagnóstico num bundle.
4. Instalar pela Play (link de aceite). A compra só funciona com o app vindo da Play, ou com a mesma
   assinatura e uma versão igual ou anterior à enviada.

## 2. Compra

- [ ] Abrir **Lumeo Premium**. O preço mostrado é o da Play para a conta (R$ 25,00/ano no Brasil).
- [ ] Comprar e escolher o meio **"Cartão de teste, sempre aprova"**. A Play mostra que é um teste e
      não cobra nada.
- [ ] Logo depois: o app mostra **Premium ativo** e o selo dourado PREMIUM; nenhum vídeo é pedido e não há
      limites (downloads, links, audiolivros, importações). **Os banners continuam**, nas mesmas telas e
      a cada 10 páginas nos livros, como no plano gratuito.
- [ ] No servidor: compra confirmada pela Play (`acknowledge`) e Premium gravado na conta. Na Play
      Console → Gerenciamento de pedidos, o pedido aparece como **teste** e **confirmado**.
- [ ] Atenção: as assinaturas de teste **renovam rápido** (o anual renova a cada 30 minutos, até 6
      vezes, e depois expira). Planeje os passos seguintes dentro desse tempo.

## 3. Restauração e outro aparelho

- [ ] Desinstalar e reinstalar pela Play (ou entrar com a mesma conta em outro aparelho) →
      **Restaurar compras**: Premium volta sem nova cobrança.
- [ ] Entrar com **outra** conta Lumeo no mesmo aparelho: essa conta **não** fica Premium (a compra é
      ligada à conta que comprou, pelo código derivado da conta enviado à Play).

## 4. Cancelamento, expiração e reembolso

- [ ] Cancelar na Play (Assinaturas): o Premium **continua** até o fim do período pago; depois volta ao
      plano gratuito (vídeos e limites de novo; o selo some).
- [ ] Deixar expirar (após as renovações de teste): o app volta ao gratuito ao consultar o servidor.
- [ ] Reembolsar pela Play Console (Gerenciamento de pedidos → Reembolsar, com revogação): o Premium
      sai na hora em que o app consulta, ou em até 24 h pela tarefa diária.

## 5. Sem internet

- [ ] Com Premium ativo, modo avião: o app continua Premium, com o selo (última resposta guardada). Uma
      assinatura que passou da data volta ao gratuito até o servidor confirmar a renovação.

## 6. Depois do teste

- [ ] Nenhuma alteração de preço ou produto foi feita durante o teste.
- [ ] Anotar o resultado de cada item acima e qualquer mensagem de erro (com a hora), para conferir os
      logs da função `premium` no Supabase.

Testes automáticos que cobrem as mesmas regras no código: `tests/PremiumPurchaseGate.test.ts`,
`tests/PremiumRestore.test.ts`, `tests/PremiumBackendService.test.ts`, `tests/ReaderPremium*.test.ts`
e, no Android, `PremiumOfferRulesTest` (JUnit).
