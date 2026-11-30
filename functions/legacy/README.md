# Código arquivado: não publicar

Esta pasta guarda, só como referência, a primeira versão das recompensas do plano gratuito, feita como
Cloud Functions do Firebase. Ela **nunca foi publicada** e tem regras **obsoletas**:

| | Firebase (arquivado) | Em vigor (Supabase, função `rewards`) |
|---|---|---|
| Downloads por vídeo | 5 | **2** |
| Cota de links | mês do calendário | **10 a cada 30 dias corridos** |
| Audiolivros | não existia | **3 grátis, depois 1 vídeo = 3** |
| Importação local offline | não existia | **autorização de uso único** |

- `monetization.ts`: as regras antigas (ainda testadas por `functions/test/monetization.test.ts`, para o
  código continuar coerente enquanto existir).
- `rewardsFirebase.ts`: as 7 funções (`getAdStatus`, `startReward`, `confirmReward`, `admobRewardCallback`,
  `reserveUsage`, `commitUsage`, `releaseUsage`) que ficavam em `functions/src/index.ts`.

Nada aqui é compilado nem publicado: `functions/tsconfig.json` só inclui `src/`, e o `firebase deploy`
compila exatamente isso. Não mova estes arquivos de volta para `src/`. Para apagar de vez, basta remover
esta pasta e o teste `functions/test/monetization.test.ts`.
