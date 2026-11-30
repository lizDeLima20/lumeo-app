# Lumeo Android — exclusão de conta e dados (preparação local)

Data: 31/10/2026. **Não publicado. Não gerar AAB nem executar os exemplos em produção sem autorização.**

> 02/11/2026: o mesmo desenho foi levado para as Edge Functions do Supabase (`supabase/functions/account`, `account-admin`; operador em `scripts/premium-account-deletion.mjs`), porque as Cloud Functions exigiriam o Blaze. Configuração em `docs/PREMIUM_BACKEND.md`. As decisões pendentes abaixo continuam valendo.

## O que foi implementado

- Configurações → Excluir conta e dados, nos quatro idiomas. Duas confirmações informam a limpeza privada, a preservação dos originais Drive, o tratamento de compras e a diferença entre pedido registrado e exclusão definitiva.
- Nova confirmação Google nativa com `reauthenticate`, sem trocar de UID. Backend exige conta verificada, token não revogado, confirmação explícita e autenticação recente. O intervalo de segurança da confirmação não é prazo de retenção.
- `requestAccountDeletion` registra protocolo idempotente e bloqueios transacionais por UID/e-mail. `accountDeletionStatus` permite acompanhar o estado no app. O pedido não exclui automaticamente o usuário nem suas compras.
- `processAccountDeletion` só executa após aprovação administrativa explícita. Inventaria as seis famílias atuais, incluindo subcoleções com pais inexistentes e transações AdMob associadas por ticket ou identificador opaco. Mudanças no inventário exigem nova revisão. Paginação e limite de inventário interrompem trabalhos grandes para revisão, sem truncar silenciosamente.
- O worker arquiva somente campos autorizados em `privacyRetainedRecords`, com justificativa e condição de revisão; remove os documentos operacionais aprovados; revoga sessões e exclui o usuário Authentication. Usa lease, etapas persistidas e arquivo determinístico para retomada. Falhas não são comunicadas como conclusão. Guardas e recibo são finalizados atomicamente, removendo UID e a lista temporária de caminhos do trabalho concluído.
- Todas as gravações atuais de compras, Hotmart e créditos consultam o bloqueio dentro da mesma transação Firestore. Guardas de token impedem religar compras apagadas automaticamente a outra conta. Os hashes são dados pseudonimizados, não dados anônimos.
- Dados novos são isolados por `account-SHA256(lumeo:UID)` em IndexedDB, OPFS, preferências do app/leitor, MP3 nativos, índice/cache Media3 e posições de audiolivros. A biblioteca anterior a essa separação (`personal`) passa, sem cópia nem movimentação, à primeira conta real que abrir o app depois da atualização; o dono é gravado uma vez no nativo (`lumeo_legacy_library`), e outras contas e o acesso de teste nunca a veem.
- Limpeza local ocorre após recarregar a WebView, antes de montar a biblioteca, evitando recriação por leitores/importadores antigos. O player nativo e seu escritor são encerrados antes da limpeza; importações MP3 usam lock. A limpeza só aceita o namespace com recibo nativo de pedido confirmado e nunca percorre links simbólicos ou apaga a raiz do app. Não apaga outras contas nem arquivos externos/Drive.
- Tokens de Drive e cabeçalhos do player em memória são descartados. A autorização OAuth na Conta Google não é automaticamente revogada; o usuário pode revogá-la nas permissões da própria Conta Google. Isso não apaga os arquivos originais.
- Pedido remoto detectado ao abrir o app apresenta confirmação local, não autoriza limpeza silenciosa. Aparelhos desconectados não são apagados remotamente. Uma marca local permite retomar a limpeza mesmo se a conta Firebase já tiver sido apagada.
- HTML estático preparado em `public/delete-account.html`, rota proposta `/delete-account` e barra final. Contato: **delima20k@gmail.com**, nome público **Lumeo Android**. Início por e-mail sem login/reinstalação, não por formulário automático.
- Política interna atualizada em pt-BR, pt-PT, en-US e es; HTML `/privacy` regenerado da mesma fonte. Login, rotas comerciais e páginas HQs/Livros não são reconstruídos para publicar estes HTMLs.

## Limites e decisões obrigatórias antes de liberar

1. **Biblioteca antiga e titularidade:** os bancos `lumeo-library-personal`/`lumeo-library`, OPFS `personal`, áudios e posições nativos antigos e preferências globais continuam nos mesmos lugares, usados pela conta dona (ver acima). A limpeza de conta não os apaga: a exclusão da biblioteca antiga pela conta dona exige revisão pelo suporte. Lembretes e notificações seguem compartilhados no aparelho.
2. **Retenção legal:** confirmar identificação jurídica do responsável e elaborar matriz por categoria, campo, fundamento, acesso e condição/prazo de revisão. Não foi configurado prazo genérico, TTL de retenção ou exclusão periódica. Guardas antirrecriação, recibos, arquivos retidos, logs, backups/PITR e desafios de suporte também precisam de decisão. Validade de token/desafio e lease são controles de segurança, não prazos de conservação.
3. **Compras:** conferir a assinatura `lumeo_premium`/`annual` e compras Hotmart diretamente nas plataformas antes de aprovar. Excluir conta não cancela renovação, não reembolsa e não apaga registros que Google/Hotmart mantenham sob suas responsabilidades. As notificações ficam impedidas de recriar dados; reconciliar estado financeiro na revisão. Não religar automaticamente tokens de UID apagado ao novo UID. Definir recuperação segura de direitos antigos, principalmente vitalício Hotmart, e comunicar o efeito ao comprador antes da execução.
4. **Atendimento:** definir operador autorizado, acesso mínimo/IAM e monitoramento da caixa oficial. O envio do desafio ao endereço já registrado é manual; nenhuma integração de envio de e-mail foi criada ou usada. Nunca enviar o desafio ao endereço alternativo indicado por quem apenas conhece o e-mail da conta. O backend valida hash, titularidade, validade de segurança e consumo único. Não solicitar senha ou código de login do Google.
5. **Escopo externo:** a aprovação exige revisão explícita de outros bancos/projetos/Storage, logs, sistemas antigos Supabase, backups, suporte e fornecedores. O worker cobre as seis famílias encontradas no Firebase atual; não promete apagar um sistema externo desconhecido. A extensão Firebase Delete User Data não é presumida instalada.
6. **Validação real:** testes em memória não comprovam IAM, regras, Eventarc, índices, entrega/repetição dos eventos, criação de contas reais ou limpeza no Android. Nada está habilitado em produção. A página não deve ser declarada publicada nem o fluxo declarado conforme à Play antes desses testes e do atendimento operacional.

## Operação administrativa (não executada em produção)

Ferramenta: `functions/scripts/review-account-deletion.mjs`, após compilar as functions. Sem `--execute` ela só inventaria e mostra contagens/hash, não dados pessoais. Para emulação, exige simultaneamente Auth e Firestore emuladores e projeto `demo-*`. Produção exige flag adicional explícita `--allow-production`; **essa flag não é autorização do usuário para usá-la agora**.

Fluxo do app: pedido confirmado → inventário → decisão jurídica/comercial → aprovação → worker → conferência de dados, Authentication e recibo. Atendimento informa o resultado ao titular; nenhuma confirmação automática por e-mail foi implementada.

Fluxo web/manual: mensagem à caixa oficial → operador localiza a conta → `--issue-support-challenge --execute` gera segredo aleatório (não é código Google) → operador o envia apenas ao endereço Firebase verificado → usuário confirma intenção e devolve segredo → `--confirm-support-challenge --verification-reference REFERENCIA --confirmation DELETE_ACCOUNT_AND_DATA --execute` recebe o segredo por stdin. O backend consome o desafio e registra o mesmo pedido idempotente. A revisão e aprovação são etapas separadas.

Não colocar segredo em argumento de shell, arquivo de decisão, ticket público ou log. A ferramenta imprime o segredo uma única vez ao operador; o banco guarda apenas hash. Não foi emitido desafio para pessoa real nesta tarefa.

O arquivo de decisão deve conter `inventoryDigest`, `legalReviewCompleted`, `externalStoresReviewed`, `purchaseRightsDecision`, `guardBasis`, `guardReviewCondition` e `decisions` para `entitlements`, `playPurchases`, `hotmartBuyers`, `adCredits`, `rewardTickets`, `rewardTransactions`. Cada decisão exige ação `delete`/`retain`, fundamento e campos explícitos; retenção exige condição de revisão. **Não há modelo pré-preenchido de exclusão total ou prazo inventado.** Use `--decision-file CAMINHO --execute` somente após as decisões efetivas. Uma falha parcial requer conferir registros já tratados; não existe rollback da exclusão, e reaprovação não recupera dados já apagados.

Não conceder aos clientes escrita nos pedidos, guardas, aprovações ou arquivo retido. As regras atuais já negam essas escritas por padrão. Proteger o caminho administrativo com IAM e conferir Cloud Audit Logs; o token Firebase de um usuário comum nunca é autorização administrativa.

## Testes e validação pendente

Comandos executáveis sem deploy/AAB:

```sh
npm run typecheck
npm --prefix functions run typecheck
npm --prefix functions run test:deletion
node --import tsx --test tests/AccountDeletion.test.ts tests/PrivacyPage.test.ts tests/PublicPrivacy.test.ts tests/FirebaseAccountGate.test.ts tests/Locales.test.ts tests/LibraryPersistence.test.ts tests/PersistentLibrary.test.ts tests/LocalAudio.test.ts tests/AudiobookNativePlayer.test.ts tests/Monetization.test.ts functions/test/*.test.ts
npm run privacy:build
npm run privacy:prepare
```

O backend usa handlers compilados reais com adaptador transacional em memória, sem Firebase real. Cobertura: pedido sem autenticação, idempotência, bloqueios, inventário órfão, isolamento, aprovação incompleta/desatualizada, falha de Auth após limpeza, retomada, retenção minimizada e desafio do suporte. Tests de cliente exercitam IndexedDB simulado, caminhos OPFS/cache, preferências isoladas e HTML/rotas.

Os handlers de webhooks Hotmart, Play e AdMob também são exercitados com APIs externas simuladas: um evento tardio não altera o banco após o pedido bloqueado. Isso ainda não substitui concorrência real de Firestore/Eventarc.

Compilação Java e JUnit: `:app:compileDebugJavaWithJavac :app:testDebugUnitTest` com JDK 21, sem assemble/bundle/install. Tests nativos incluem caminho restrito, repetição e recusa de symlink. O build web de verificação é separado de `dist` e não sincroniza assets Android.

Ainda testar antes de publicar:

- Android real: conta correta/incorreta/cancelamento da confirmação; duas contas; biblioteca antiga; MP3 em reprodução/importação; interrupção do processo; falta de espaço/permissão; retomada após exclusão no servidor; funcionamento offline e ausência de recriação; arquivos Drive originais preservados; lembretes legados revisados.
- Emuladores Auth/Firestore e Functions/Eventarc isolados: regras negando aprovação pelo cliente, token revogado, autenticação antiga, concorrência real entre webhook e exclusão, worker duplicado/timeout/lease, subcoleções/órfãos, inventário grande e retomada após reaprovação.
- Play/Hotmart em ambiente de teste: assinatura ativa/cancelada, renovação tardia, refund/chargeback, vitalício antigo, nova conta Google com mesmo e-mail e restauração segura sem apropriação.
- Página local: mobile/desktop, leitores de tela, abertura do e-mail, alternativa copiável e acesso sem login. Nenhum navegador estava disponível na sessão para revisão visual.
- Após autorização futura: aplicar somente os HTMLs/regras à fonte exata do site existente, testar deployment isolado, atendimento e backend, cadastrar URL real de exclusão no formulário de Segurança dos dados da Play e só então considerar produção.

## Referências oficiais consultadas

- Google Play: https://support.google.com/googleplay/android-developer/answer/13327111?hl=pt-BR
- Firebase: https://firebase.google.com/docs/auth/android/manage-users e https://firebase.google.com/docs/firestore/manage-data/delete-data

O canal web por e-mail é permitido pela documentação, mas a existência de HTML local não equivale a atendimento operacional, publicação ou aprovação da Google Play.
