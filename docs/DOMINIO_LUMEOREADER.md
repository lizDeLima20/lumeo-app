# Domínio lumeoreader.com: configurações

Os dois domínios apontam para o **mesmo projeto Vercel** (`lumeo-livros`).

- **O domínio antigo `lumeo-livros.vercel.app` continua igual** e nunca é redirecionado. Ele atende o que o Android em produção usa:
  - `/api` (BFF);
  - `app-ads.txt` (AdMob);
  - `/privacy`, `/excluir-conta` e `/delete-account` (cadastrados na Play).
- **O domínio novo** ganha:
  - a página inicial pública;
  - o login do Firebase no próprio domínio;
  - os links públicos da Comunidade;
  - os App Links.

**Nada foi publicado.** Verificação OAuth do Google em [GOOGLE_OAUTH_VERIFICATION.md](GOOGLE_OAUTH_VERIFICATION.md).

## 1. O que já está pronto no código

| Peça | Arquivo | O que faz |
|---|---|---|
| Página inicial | `public/home.html`, `public/home.js` | Identidade visual, descrição, 6 funcionalidades, privacidade e Google Drive, Premium, suporte e links. 4 idiomas, sem script embutido (compatível com a CSP). Escolhe o idioma do visitante. Se aberta como app instalado, vai direto para `/library` |
| Raiz do domínio novo | `middleware.ts` | Em `lumeoreader.com/` (e `www`) serve a página inicial. Qualquer outro domínio segue como antes. Também em `/sobre` (`vercel.json`) |
| www → domínio principal | `vercel.json` (`redirects`) | Só para o host `www.lumeoreader.com` |
| Login do Firebase no domínio próprio | `vercel.json` (`/__/auth/*` e `/__/firebase/*` → `lumeo-leitor.firebaseapp.com`) | Permite `VITE_FIREBASE_AUTH_DOMAIN=lumeoreader.com`, recomendado pelo Google para navegadores que bloqueiam armazenamento de terceiros. A CSP passou a `frame-ancestors 'self'` (outros sites continuam sem poder emoldurar o Lumeo) e `frame-src` aceita `'self'` |
| CORS das funções | `supabase/functions/_shared/cors.ts` em `community`, `library` e `premium` | Só lumeoreader.com, www e lumeo-livros.vercel.app (ou a lista do segredo `LUMEO_WEB_ORIGINS`). **Requisições sem Origin (o Android) passam como antes.** `account`, `rewards` e `account-admin` não mudam |
| Páginas públicas | `api/share.ts` | Endereço canônico fixo `https://lumeoreader.com` (ou `LUMEO_PUBLIC_URL`), nunca o Host da requisição |
| App Links | `public/.well-known/assetlinks.json` | `com.lumeo.reader` com o SHA-256 da chave de assinatura do app. Os filtros no manifesto do Android entram numa versão futura (precisa de AAB) |
| robots.txt | `public/robots.txt` | Libera o site e bloqueia `/api/` e `/__/` |
| Variáveis | `.env.example` | `VITE_FIREBASE_AUTH_DOMAIN` e `VITE_LUMEO_PUBLIC_URL` |

## 2. Configurações fora do código (com sua autorização, nesta ordem)

1. **Vercel > Domains:**
   - manter os dois domínios;
   - **não** ativar redirecionamento do domínio antigo para o novo;
   - pode deixar `www` redirecionando, que o `vercel.json` já faz.
2. **Google Search Console:** verificar `lumeoreader.com` por DNS TXT.
3. **Firebase Authentication > Settings > Authorized domains:** adicionar `lumeoreader.com` e `www.lumeoreader.com`, **mantendo** `lumeo-livros.vercel.app`, `localhost` e os do Firebase.
4. **Google Cloud > Credentials:**
   - **cliente OAuth web:**
     - origens JavaScript: `https://lumeoreader.com` e `https://www.lumeoreader.com` (mantendo as atuais);
     - URI de redirecionamento: `https://lumeoreader.com/__/auth/handler`;
   - **chaves de API do navegador** (Firebase web e Drive público): restrição por referenciador acrescentando `https://lumeoreader.com/*` e `https://www.lumeoreader.com/*`, mantendo as atuais;
   - **a chave Android do Drive público não muda.**
5. **Vercel > Environment Variables (Production), no build do Lumeo Web:**
   - `VITE_LUMEO_WEB_ACCOUNT=firebase`;
   - `VITE_FIREBASE_*`, com `VITE_FIREBASE_AUTH_DOMAIN=lumeoreader.com`;
   - `VITE_LUMEO_PUBLIC_URL=https://lumeoreader.com`, só quando as páginas públicas estiverem no ar;
   - `LUMEO_PUBLIC_URL`, opcional (o padrão já é lumeoreader.com).
6. **BFF (Vercel):** `ALLOWED_ORIGINS=https://lumeo-livros.vercel.app,https://lumeoreader.com,https://www.lumeoreader.com`. O Android continua liberado: o servidor acrescenta `https://localhost` sozinho.
7. **Supabase:** o segredo `LUMEO_WEB_ORIGINS` é opcional (o padrão já cobre os três sites). Publicar `community`, `library` e `premium` com o CORS junto com as migrações pendentes.
8. **Prévia antes de produção:** fazer um deploy de prévia da Vercel e conferir:
   - a raiz de lumeoreader.com mostra a página inicial;
   - a raiz de lumeo-livros.vercel.app mostra o app;
   - continuam respondendo `/privacy`, `/excluir-conta`, `/app-ads.txt`, `/api/ready` e `/.well-known/assetlinks.json`.
9. **Play Console:** depois de publicado, o site do desenvolvedor pode passar a `https://lumeoreader.com`. Só faça isso quando `https://lumeoreader.com/app-ads.txt` responder igual ao atual (ele já responde, porque é o mesmo projeto), para o AdMob não perder a verificação.

## 3. AdSense (depois da aprovação do domínio)

- Pedir a revisão do site no AdSense com `lumeoreader.com`.
- Criar `public/ads.txt` com a linha que o AdSense indicar.
- Liberar o AdSense na CSP só quando os anúncios web forem aprovados ([LUMEO_WEB_MONETIZATION.md](LUMEO_WEB_MONETIZATION.md)). **Os anúncios web continuam desligados.**

## 4. E-mails profissionais (planejamento)

- **Provedor:** Google Workspace ou Zoho Mail, no domínio `lumeoreader.com`.
- **Registros DNS na Vercel:**
  - **MX** do provedor;
  - **SPF** (`v=spf1 include:<provedor> ~all`);
  - **DKIM** (chave gerada pelo provedor);
  - **DMARC** (`_dmarc`, começando com `p=none` e um endereço de relatórios).
- **Endereços sugeridos:** `suporte@`, `privacidade@` e `contato@`.
- **Trocar o contato de** Política de Privacidade, página inicial, ficha da Play e tela de consentimento OAuth **só quando a caixa estiver recebendo**. Até lá vale o contato atual.

## 5. Testes

- `tests/LumeoReaderDomain.test.ts`:
  - **CORS:** Android sem Origin inalterado; sites permitidos; outros recusados; segredo validado;
  - **página inicial:** middleware só no domínio novo, conteúdo nos 4 idiomas, compatível com a CSP;
  - **domínio antigo:** nunca redirecionado; `/api`, `app-ads.txt` e privacidade intactos;
  - **App Links** e endereço canônico fixo.
- `npm run test:home-layout` (`scripts/check-home-layout.mjs`): a página inicial no Chrome real, 4 idiomas, claro e escuro, celular pequeno a desktop, e a escolha automática do idioma.
