# Lumeo Web: proposta de monetização e publicidade

**Status:** proposta para aprovação separada.
- A publicidade web está **preparada no código e desligada**.
- O AdMob do Android, o Play Billing, o Premium e as regras de vídeos premiados **não foram alterados**.
- Nada publicado.

---

## 1. Princípios

1. **Plataformas separadas, um só Premium.** Android: AdMob (como hoje). Web: Google AdSense (e, depois, Google Ad Manager). **Premium remove anúncios nas duas**: o status vem do mesmo servidor (`/premium/entitlement`).
2. **Anúncio só onde as políticas do Google permitem e a experiência aguenta.**
   - Nunca na leitura, no Estúdio, na publicação, na moderação, em pagamento ou conta.
   - Nunca ao lado de conteúdo não aprovado.
3. **Desligado até tudo estar aprovado**: domínio próprio, conta AdSense, `ads.txt` e consentimento.

## 2. Publicidade na web (preparada, desligada)

### O que já está no código: `src/monetization/WebAds.ts`

| Peça | Comportamento |
|---|---|
| `webAdsConfig()` | Liga **só** com `VITE_WEB_ADS=adsense` + `VITE_ADSENSE_CLIENT` (`ca-pub-` + 16 dígitos) + `VITE_ADSENSE_BANNER_SLOT` + `VITE_WEB_ADS_DOMAIN_APPROVED=true`, e nunca no app Android. Sem isso, `enabled: false` com o motivo. |
| `webAdAllowed()` | Permitido só nas telas de navegação do Android (`MONETIZATION.adRoutes`) e nas páginas públicas da Comunidade. Nunca com Premium, nunca antes do consentimento. Nas páginas de obra e autor, **só com conteúdo aprovado**. Tudo o que não está listado fica proibido. |
| `WebAdSlot` | Um banner **responsivo e discreto** no fluxo da página, depois do conteúdo, com o rótulo "Publicidade". Nunca fixo sobre o texto, nunca em diálogos. O script do AdSense só é carregado quando o primeiro espaço permitido aparece. |
| Proteção extra | A **CSP do site não libera** `pagead2.googlesyndication.com`: mesmo que a chave fosse ligada por engano, o navegador bloquearia o anúncio. Liberar a CSP faz parte da ativação. |

`tests/WebAds.test.ts` (5 testes):
- desligada por padrão e no Android;
- Premium remove; sem consentimento não carrega;
- todas as telas proibidas; Comunidade só com conteúdo aprovado;
- AdMob e CSP intocados.

### Onde aparece (quando ativada)

| Tela | Banner | Observação |
|---|---|---|
| Biblioteca, estantes, Explorar, detalhes, audiolivros | Sim (fim da página) | Mesmas telas do Android |
| Comunidade (feed) | Sim | O feed só tem obras aprovadas |
| Página da obra / do autor | Só se a obra estiver publicada e o autor ativo | Nunca em rascunho, revisão ou rejeitada |
| Leitores, Estúdio, Minhas obras, publicação, moderação, Premium, Configurações, login | **Nunca** | Leitura e edição sem distração; políticas do Google |

### Ativação: passos (cada um com sua autorização)
1. **Domínio próprio.** O AdSense não aprova subdomínios `*.vercel.app`.
2. **Conta AdSense:** cadastro do site e revisão do Google.
3. **`ads.txt`** na raiz do domínio, com a linha que o AdSense fornecer (`google.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0`).
   - O `public/app-ads.txt` atual é do AdMob (app Android) e continua como está. Se o domínio do site for o mesmo do desenvolvedor na Play, os dois arquivos convivem.
4. **Consentimento.** A mensagem de privacidade do Google (CMP certificada, TCF 2.2 para EEE/Reino Unido/Suíça) e o aviso para a LGPD. Os anúncios só carregam depois da escolha (`consentReady`).
5. **CSP**: incluir os domínios do AdSense.
6. **Política de Privacidade**: acrescentar a publicidade na web.
7. **Build web** com as quatro variáveis.

### Anúncios recompensados no navegador (avaliação)
- **Google Ad Manager**: o formato *rewarded* do GPT funciona em páginas web (sobretudo no celular). Exige conta Ad Manager e aprovação.
- **Limite importante:** diferentemente do AdMob, o recompensado web **não tem verificação no servidor (SSV)**. O "assistiu" chega só pelo navegador, e um usuário mal-intencionado pode simular.
- **Proposta para reaproveitar as regras e cotas do Android** (`RewardGate` e `rewards` no servidor):
  - o servidor emite um **tíquete** por vídeo (igual ao Android);
  - o navegador o confirma no evento `rewardedSlotGranted`;
  - o servidor aplica **limites por conta mais baixos** que no Android, para compensar a falta de verificação.
  - Recompensas só de baixo valor (por exemplo, um download), nunca Premium.
- **Recomendação:** fase 2, depois do AdSense estável.

### Plano gratuito na web (decisão)
Sem vídeos na web, um usuário gratuito poderia usar o site para escapar das regras do Android. Como as cotas já são do servidor (por conta), as opções são:
- (a) mesma cota, sem opção de vídeo: atingiu o limite, Premium ou esperar;
- (b) cota com vídeo recompensado web (acima).

**Recomendado: (a)** até a fase 2.

## 3. Monetização das obras da Comunidade (propostas)

| Opção | Como | Prós | Contras / cuidados |
|---|---|---|---|
| **A. Publicidade nas páginas públicas** (já preparada) | Banner nas páginas de obra aprovada | Simples, sem custo para o leitor | Receita baixa por página; exige obra aprovada |
| **B. Premium inclui recursos de autor** | Por exemplo: mais contas do Drive, estatísticas da obra, destaque no feed por tempo limitado | Aproveita a assinatura existente | Não pode virar "pague para ser aprovado": a moderação continua igual para todos |
| **C. Apoio ao autor ("gorjeta")** | Link para o autor receber diretamente (Pix, Ko-fi, Apoia.se), exibido na página do autor | O Lumeo não intermedia pagamento | Moderar links; no app Android, cuidado com as regras da Play sobre pagamentos por conteúdo digital |
| **D. Repasse de receita de anúncios** | Parte do AdSense das páginas da obra vai ao autor | Incentivo forte | Exige contrato, cadastro fiscal e pagamentos: projeto grande; deixar para depois |
| **E. Venda de obras** | Obras pagas na Comunidade | Receita direta | No Android, conteúdo digital vendido dentro do app passa pelo Play Billing (taxa); na web, gateway próprio. Complexo, com implicações fiscais. **Não recomendado agora** |

**Recomendação de ordem:**
1. A, quando o domínio for aprovado;
2. B, sem mexer nas regras atuais do Premium até sua aprovação;
3. C, depois de validar a moderação de links;
4. D e E, só com estrutura jurídica e fiscal.

## 4. Premium na web
- Hoje: o site **só mostra** o status (`WebPremiumBilling`); não vende nada.
- Venda na web (opcional, decisão sua): pela Hotmart (já reconhecida pelo servidor) ou por um gateway próprio.
  - O app Android **não pode** levar o usuário para comprar na web (regras da Google Play contra direcionamento).
  - Na web, o Premium vendido vale nas duas plataformas pelo mesmo UID.

## 5. Custos e receita (ordem de grandeza)
- **AdSense e Ad Manager:** sem custo; receita por mil visualizações varia muito por país e público. Para leitores no Brasil, costuma ser baixa.
- **Consentimento:** a CMP do Google é gratuita.
- **Domínio:** cerca de R$ 40 a 80/ano.

## 6. Pendências (todas precisam da sua aprovação)
1. Domínio próprio e conta AdSense.
2. `ads.txt`, CMP, CSP e Política de Privacidade.
3. Decisão sobre o plano gratuito na web e sobre os recompensados (fase 2).
4. Escolha das opções de monetização da Comunidade.
