# Entrega atual — somente Política de Privacidade (31/10/2026)

**Esta orientação substitui o histórico abaixo. Não publicar o aplicativo nem o pacote antigo.**

Destino único: https://lumeo-livros.vercel.app/privacy. Nome público: **Lumeo Android**. Contato oficial: **delima20k@gmail.com**.

HTML preparado: `public/privacy.html`. O texto cobre Firebase, Google Drive, MP3, Google Play Billing, Hotmart e AdMob. Não anuncia protocolo de exclusão, migração, isolamento por UID ou exclusão automática como funcionalidades disponíveis. Identificação jurídica, retenção e procedimento efetivo de atendimento continuam pendentes, sem informações inventadas.

## Preparação isolada vigente

```sh
npm run privacy:build
npm run privacy:prepare
node --import tsx --test tests/PublicPrivacy.test.ts
```

O texto web fica em `scripts/public-privacy-content.ts`, baseado na política Android revista, mas sem importar em execução a política do app alterada com recursos locais não aprovados. A política interna do app não foi editada nesta correção.

`privacy:build` agora gera **somente** `public/privacy.html`. `privacy:prepare` gera **artifacts/privacy-only-publication/** com quatro arquivos: `privacy.html`, `route-changes.json`, `manifest.json` e `README.md`. O manifesto mantém `readyForProduction=false` e `deploymentPerformed=false`. Não inclui código do aplicativo, Firebase ou página de exclusão.

As duas regras do pacote são orientação de integração para `/privacy` e `/privacy/`; não substituem o `vercel.json` inteiro. Após autorização futura, aplicar somente esse HTML no diretório público da fonte exata do site existente e mesclar as regras apenas se necessárias. Preservar login, biblioteca, assets, endpoints e todas as outras rotas. O pacote não é um site independente.

**Não usar `artifacts/privacy-publication/` nem fazer deploy da árvore de trabalho atual.** Ambos contêm itens de outras tarefas. `vercel.json` ainda possui regras anteriores `/delete-account`, que não entram nesta entrega; nenhuma rota foi editada nesta correção.

## Pendências e relatório

- Confirmar identificação jurídica do responsável, distinta do nome público.
- Aprovar retenção por categoria e procedimento real de atendimento aos direitos; esta página não implementa esses processos.
- Revisar o HTML final e confirmar o acesso autorizado à Vercel e à fonte de produção.
- Depois de autorização futura, validar primeiro em deployment isolado da fonte correta, incluindo acesso sem login e preservação das demais rotas.

As alterações anteriores fora do escopo ainda estão na árvore local e não foram revertidas automaticamente. Origem e arquivos: [PRIVACY_SCOPE_REPORT.md](PRIVACY_SCOPE_REPORT.md).

Nesta correção não houve edição em `src/`, `android/`, `functions/`, `vercel.json`, `package.json` ou Firebase. Não houve commit, push, deploy, APK ou AAB.

---

# Histórico anterior — não utilizar como instrução vigente

O conteúdo abaixo documenta a preparação anterior que misturava exclusão de conta. Está preservado como histórico, não como autorização de implementação ou publicação.

Destino existente: `https://lumeo-livros.vercel.app/privacy`. A nova rota proposta `/delete-account` foi preparada no mesmo site, sem criar projeto alternativo. **Nada foi publicado.**

O fluxo local de solicitação e processamento de exclusão está descrito em [ACCOUNT_DELETION.md](ACCOUNT_DELETION.md), incluindo limitações, decisões legais/comerciais, atendimento e validações ainda obrigatórias. Não declarar o fluxo pronto para produção apenas com os testes locais.

## Preparação local

- A fonte é `src/i18n/PrivacyPolicyContent.ts`, incluindo as alterações preexistentes de MP3 e anúncios. A página declara expressamente o escopo Lumeo Android.
- `npm run privacy:build` gera `public/privacy.html` a partir desse texto. O HTML inclui a política inteira e não inicializa login, biblioteca, seleção de idioma, anúncios ou ferramentas de medição. A versão pública inicial é em português brasileiro; os quatro idiomas continuam disponíveis na política interna do aplicativo.
- Quatro regras específicas de `vercel.json` servem `/privacy`, `/privacy/`, `/delete-account` e `/delete-account/`. As demais regras e destinos permanecem iguais. A página nova de solicitação é estática, usa o contato oficial e não depende do login do site.
- O build web gera as duas páginas antes de empacotar os arquivos públicos. A tarefa posterior de exclusão modificou o fluxo Android de conta/armazenamento; consultar o relatório específico antes de qualquer publicação. Nenhum release/AAB foi gerado.
- `npm run privacy:prepare` monta um pacote apenas das páginas legais em `artifacts/privacy-publication/`, com dois HTMLs, quatro regras a mesclar e manifesto de hashes/pendências. Esse pacote não é um site completo nem deve ser enviado diretamente à Vercel.

## Conteúdo conferido no código

Firebase Authentication para conta Android; Cloud Functions e Firestore para validação de Premium e registros de créditos; Google Drive com autorização somente de leitura; arquivos locais e MP3; assinatura anual `lumeo_premium` / `annual` com preço do Google Play; compras anteriores Hotmart; AdMob e vídeos premiados quando ativados; consultas opcionais no leitor e processamento local de texto/balões.

O nome público do serviço, Lumeo Android, e o contato oficial de suporte e privacidade, delima20k@gmail.com, foram confirmados pelo usuário e incluídos nos quatro idiomas e no HTML preparado. O nome público não é apresentado como identificação jurídica. A política agora descreve solicitação com confirmação Google, protocolo, limpeza privada e execução pelo servidor após revisão administrativa; não promete conclusão imediata nem publicação já realizada. O texto distingue sair da conta, apagar dados locais, excluir conta e cancelar assinatura. Não foram inventados nome jurídico ou prazos de retenção.

## Pendências que bloqueiam a publicação final

1. Confirmar a identificação jurídica do responsável pelo tratamento. O nome público Lumeo Android e o contato delima20k@gmail.com já foram confirmados; não substituem essa identificação jurídica.
2. Definir e aprovar prazos de retenção por categoria de dados, incluindo conta, compras, créditos, tickets e transações de anúncios, eventuais backups e exceções. Há expiração lógica de alguns tickets, mas isso não comprova exclusão física dos registros.
3. Validar e operacionalizar o fluxo preparado de exclusão Firebase/Firestore: atendimento verificado, testes nos emuladores/aparelho e revisão legal/comercial antes de aprovar pedidos. Decidir migração da biblioteca antiga compartilhada, recuperação de compras e exceções. O backend não apaga definitivamente sem aprovação administrativa.
4. Revisar os textos finais após essas definições. A redação local expõe as lacunas e é um rascunho para aprovação, não uma declaração de que a política está finalizada.
5. Recuperar acesso autorizado à Vercel: a credencial local respondeu HTTP 403 em consultas GET. Confirmar o projeto que possui `lumeo-livros.vercel.app`, seu deployment de produção e a configuração efetiva.

## Preservação do site publicado

O aplicativo web publicado é anterior ao código Android atual: o JavaScript público examinado (`index-DVWJ0Qki.js`) ainda utiliza login e biblioteca com infraestrutura legada. Por isso, NÃO publicar o diretório de trabalho inteiro nem atualizar o aplicativo web junto com a política.

Após recuperar acesso à Vercel, obter a fonte exata do deployment atual em um checkout isolado e aplicar somente o HTML gerado e as duas regras de `/privacy`. Preservar integralmente o build, as funções, os assets, o login, os parâmetros de configuração e todas as outras rotas dessa fonte. Se não for possível obter a fonte correta, interromper a publicação e relatar a divergência; não reconstruir o site a partir de uma cópia incompleta de arquivos públicos.

Validar essa alteração em deployment isolado: `/privacy` e `/privacy/` devem responder 200 com política completa sem JavaScript, cookies ou login; `/login`, `/register`, `/library` e os endpoints existentes devem conservar o comportamento anterior. Conferir CSP e layout mobile/desktop. Somente promover após autorização explícita e resolução das pendências de conteúdo. Não houve deploy, commit ou push nesta tarefa.

## Verificações locais realizadas

- Após configurar o nome público e o e-mail oficial: 49 testes de política pública/interna e idiomas aprovados (`PrivacyPage`, `PublicPrivacy`, `Locales`). A execução restrita falhou sem diagnóstico; a repetição fora do sandbox passou. As duas cópias do HTML são idênticas e o hash do manifesto foi validado.
- 81 testes aprovados: conteúdo da política, geração do HTML, escape de conteúdo, regras públicas, autenticação, persistência de sessão, navegação e idiomas.
- `npm run typecheck`: aprovado.
- Build web com Vite: aprovado em `/tmp/lumeo-privacy-web-build-20261031`, sem executar build Android, release ou bundle. Há avisos de módulos simultaneamente estáticos/dinâmicos e chunks grandes; não houve erro de compilação.
- O build anterior incluiu `privacy.html`, idêntico à cópia pública então gerada. Após atualizar o nome público e o contato, os HTMLs e o pacote local foram regenerados; o manifesto registra o tamanho e o hash SHA-256 atuais.
- Verificação HTTP local do artefato, simulando as duas regras específicas da Vercel: `/privacy` e `/privacy/` entregam 200 com o texto completo sem scripts; `/login`, `/register` e `/library` mantêm o shell do app.
- Essa verificação não comprova o estado da Vercel nem substitui um teste visual ou de login no deployment isolado da fonte de produção. Não foi enviado nenhum dado de login, feito cadastro nem acessada conta de usuário.
- Na preparação inicial não havia função de exclusão. A tarefa seguinte acrescentou o fluxo documentado em `ACCOUNT_DELETION.md`; TTL ou prazo genérico de retenção continuam não definidos. As decisões externas não foram apresentadas como resolvidas.
- A revisão de whitespace limitada aos arquivos desta alteração passou. A árvore completa já possui um aviso de linha em branco em `src/styles/home.css`, fora deste trabalho, que foi preservado.
