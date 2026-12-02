# Lumeo Web × Android: paridade, layout e Estúdio (Etapa 9)

Trabalho feito só no site (ramo `lumeo-web-estudio`). O Android serviu de referência e **não mudou**:
- o layout novo vale só no navegador (`<html data-platform="web">`, arquivo `src/styles/web-desktop.css`);
- o Estúdio e a Comunidade continuam "Em breve" no Android.

Não foram tocados:
- Meta;
- anúncios;
- Premium em produção;
- e-mails;
- domínio;
- OAuth;
- produção (`main`).

## 1. Android × Web, tela por tela

O site e o Android usam o **mesmo código** (as mesmas telas e leitores). As diferenças são de plataforma (o que só existe no celular) ou de configuração (o que depende de você no console).

| Área | Android | Web antes | Web agora | Falta (quem) |
|---|---|---|---|---|
| Início | Livro 3D, Adicionar, Audiolivros, Comunidade | Coluna estreita no meio | Duas colunas no computador: texto e ações à esquerda, livro à direita | — |
| Biblioteca | Estantes por gênero | Igual (largura total) | Igual | — |
| E-books (PDF/EPUB) | Leitor de livros | Igual; no computador, página dupla | Igual | — |
| HQs (PDF/CBZ/CBR) | Leitor de HQs com ampliação de balões | Igual | Igual (o mesmo motor também na prévia do Estúdio) | — |
| Audiolivros/músicas | Player nativo; importar áudio do aparelho | Player do navegador; sem áudio local | Player à esquerda (fixo), coleções à direita | Áudio local: só Android (plugin nativo) |
| Link manual do Google Drive | Menu → "Adicionar link do Drive" → Explorar | **Não existia**: Explorar era o catálogo antigo do site e mostrava "Não foi possível conectar ao servidor" | **A mesma janela do Android**: colar o link → OK → nome lido da pasta → Livros, HQs ou Audiolivros → Adicionar. O mesmo armazenamento dos links (IndexedDB da conta), as mesmas pastas, subpastas e arquivos. Botão **"Adicionar link" à vista**: na barra, ao lado de "Adicionar livro", no topo de Explorar e na gaveta do celular | **Você:** chave de navegador com a Drive API (ver §3.1). Sem ela o Google recusa a leitura da pasta no navegador |
| Importar do aparelho | PDF/EPUB/CBZ/CBR | Igual (formulário esticado) | Igual, formulário em duas colunas | — |
| Configurações | Tema, idioma, armazenamento, excluir conta | Cards empilhados e esticados; OneDrive com botões que não funcionavam | Grade de cards; OneDrive só aparece quando configurado | Excluir conta pelo site: caminho HTTP (pendência da Etapa 1); hoje `/excluir-conta` |
| Login/conta | Google (Firebase nativo) | Biblioteca local, sem conta | Igual (o código do login web está pronto desde a Etapa 1) | **Você:** app web no Firebase e domínios autorizados (§3.2) |
| Premium | Google Play Billing | Botão "Assinar" desativado (botão morto) | Status **real** do servidor (`/premium/entitlement`); "Assinar no app Android" abre a página do Lumeo na Google Play; "Atualizar status" consulta o servidor. Sem compra simulada, sem Play Billing no navegador | Funciona com o login web ativo (§3.2); até lá, a tela diz isso, sem botão morto |
| Compartilhar | Folha nativa | Web Share/cópia | Igual, dentro do menu "Mais" | — |
| Anúncios | AdMob | Desligados | Desligados (sem mudança) | — |
| Estúdio | "Em breve" | Prévia | Editor no estilo Canva, importação de páginas, prévia no leitor real (§2) | Publicar no site: pendências da Etapa 8 |
| Comunidade | "Em breve" | Prévia (demonstração no navegador) | Largura total | Servidor da Comunidade (Etapa 8) |
| Sincronização | Plugin | HTTP (função não publicada) | Igual | Publicar a função `library` (Etapa 2) |

### Layout
- **Barra superior** ocupa a janela toda, com a marca à esquerda.
- **Visíveis na barra:** Adicionar livro, Início, Biblioteca, Explorar, Audiolivros, Comunidade e Estúdio.
- **"Adicionar link"** fica à vista na barra, ao lado de "Adicionar livro".
- **No menu "Mais":** Premium, Compartilhar, Configurações e Sair. Antes eram 11 botões, e em 1280 px o "Sair" ficava cortado.
- **Entre 1024 e 1279 px** a barra fica mais compacta e "Início" sai dela (o logotipo leva ao Início); cabe nos 4 idiomas sem rolagem lateral.
- **Páginas** usam a largura inteira, com a mesma margem da barra (`--web-gutter`), sem coluna estreita no meio.
- **Celular e tablet em pé:** continua o layout do app, com barra inferior e gaveta.

## 2. Estúdio

### Editor no estilo Canva

| Parte | O que mudou |
|---|---|
| Barra do editor | Uma só barra: ‹ Estúdio, título editável no lugar, "Salvo", e os botões **Importar páginas · Salvar · Visualizar · Exportar ▾ · Detalhes e capa** |
| Tela | No computador, o editor ocupa a janela: páginas (miniaturas) à esquerda, tela grande no centro (a página cabe na altura disponível) e o inspetor à direita |
| Sem empilhamento | Autor e capa passaram para a janela "Detalhes e capa"; os formatos (PDF/EPUB/CBZ) ficam no menu "Exportar" |

### Importar páginas (PDF, PNG, JPG, WebP, CBZ, CBR)

| Recurso | Como funciona |
|---|---|
| Arquivos aceitos | PDF (uma ou várias páginas), imagens, CBZ e CBR, vários de uma vez |
| Escolha das páginas | Miniaturas com caixas, "Todas/Nenhuma" e lista digitada ("1-3, 5") |
| Onde entram | "Depois da página atual" ou "No fim da HQ", num único passo de desfazer |
| Arrastar e soltar | PDF, CBZ ou CBR sobre a página, ou qualquer arquivo sobre a faixa de páginas |
| Forma e resolução | Cada página guarda **a própria proporção** (A4, paisagem, quadrada, tira vertical) e **a própria resolução**: até 3200 px no lado maior ao importar, e a exportação usa a resolução da arte, até 16 MP por página |
| Base editável | A arte vira a **camada base** ("Página importada", travada, sem cortes), e balões, textos, imagens e formas ficam por cima. Destravar permite mover ou trocar |
| Segurança | O tipo é lido dos bytes, não do nome; SVG é recusado. CBZ/CBR passam pelas mesmas verificações do leitor (caminhos, tamanhos, senha) |
| Desempenho | Uma página por vez (um PDF longo nunca fica inteiro na memória); miniaturas só quando aparecem na tela |

Arquivos: `src/studio/media/StudioPageImporter.ts`, `BrowserPageSources.ts`, `src/views/studio/PageImportDialog.ts`, `VisualDocument.ts` (`height` por página, `importedPage`), `SceneRenderer.ts` (`scaleFor`).

### Prévia no leitor real ("Visualizar")
- **O mesmo leitor da biblioteca.** A HQ é exportada em PDF na memória e aberta no **mesmo `ComicReaderView`**:
  - navegação horizontal e setas;
  - **o mesmo motor de balões** (detecção, OCR e ampliação ao tocar);
  - temas e configurações de leitura.
- **Em volta do leitor:**
  - barra com "‹ Voltar ao editor";
  - **zoom** (+/−, Ctrl + roda; arrastar para olhar a página);
  - **tela cheia**.
- **Voltar** (botão, ‹ ou Esc) fecha a prévia sobre o editor, que nunca saiu da tela: nada se perde.
- **Nada fica guardado.** A prévia não entra na biblioteca, não guarda progresso, não anuncia "leitura concluída", e os balões encontrados ficam só na memória (`MemoryComicConversionCache`).
- **Balão de fala.** Passou a ser a **elipse clássica**. O retângulo arredondado antigo era recusado pelo motor de balões ("contorno não confiável"), então os balões feitos no Estúdio **não ampliavam** no leitor. Com a elipse:
  - o leitor reconhece os balões e lê o texto exato ("OLÁ! VOCÊ VIU O QUE ACONTECEU ONTEM À NOITE?");
  - o balão amplia ao clicar (teste no Chrome, §4).
  - Pensamento, grito e legenda não mudaram.

O leitor recebeu só parâmetros **opcionais** (`ComicReaderOptions`: `preview`, `conversionCache`); a biblioteca, inclusive no Android, chama o leitor exatamente como antes (protegido por teste).

## 3. O que depende de você (console), sem mudar nada durante a verificação OAuth

1. **Chave de navegador do Google Drive** (Google Cloud → APIs e serviços → Credenciais → Criar chave de API):
   - restrição de aplicativo: **referenciadores HTTP** — `https://lumeoreader.com/*`, `https://www.lumeoreader.com/*`, `https://lumeo-livros-*-delima-dev.vercel.app/*` (prévias) e `http://localhost:5173/*`;
   - restrição de API: **somente Google Drive API**;
   - colocar em `VITE_GOOGLE_DRIVE_PUBLIC_API_KEY` na Vercel (é um identificador público, não um segredo).
   - Verificado só para leitura: o projeto `lumeo-leitor` tem a "Browser key (auto created by Firebase)", mas **sem** a Drive API, e a chave atual do `.env.local` é recusada pelo Google no navegador ("Permission denied on the service"). Não foi criada nem alterada nenhuma chave.
2. **Login no site** (Firebase → Configurações do projeto → Adicionar app → Web):
   - em Authentication → Domínios autorizados, incluir `lumeoreader.com`, `www.lumeoreader.com` e o domínio da prévia;
   - na Vercel, `VITE_LUMEO_WEB_ACCOUNT=firebase` e `VITE_FIREBASE_*`.
   - Verificado só para leitura: hoje não há app web, e os domínios autorizados são `localhost`, `lumeo-leitor.firebaseapp.com` e `lumeo-leitor.web.app`. Isso liga a conta, o Premium com status real e a sincronização no site.
3. **Origem OAuth `https://lumeoreader.com`** no cliente web (o erro `origin_mismatch`): **depois** que a verificação OAuth terminar.

## 4. Testes

### Testes automáticos
- **Novo arquivo `tests/WebStudioParity.test.ts`** (20 testes):
  - tipos de arquivo e listas de páginas ("1-3, 5");
  - vários arquivos em sequência;
  - importação página a página, com falha isolada e cancelamento;
  - proporção A4, quadrada e limites;
  - altura guardada e validada;
  - importar como um passo de desfazer;
  - resolução na exportação até o limite de pixels;
  - tipo lido dos bytes, com SVG recusado e redução para 3200 px;
  - prévia sem biblioteca e sem progresso, com cache só em memória;
  - o mesmo leitor e o mesmo motor de balões;
  - balão de fala em elipse;
  - CSS largo só com `data-platform="web"`;
  - menu "Mais" com o link do Drive;
  - Explorar pessoal no site;
  - Premium sem compra;
  - OneDrive só configurado;
  - textos nos 4 idiomas com os mesmos parâmetros.
- **Testes de guarda atualizados**, mantendo o que protegem:
  - o leitor da biblioteca usa o cache padrão;
  - a conclusão de leitura continua anunciada fora da prévia;
  - o cabeçalho reutiliza os mesmos itens;
  - Compartilhar não depende do Premium;
  - as palavras iguais em espanhol entraram como exceções.
- **Regressão:**
  - 1937 testes: todos passam, menos 3 que **também falham no commit original `47ce000`, com o mesmo erro**:
    - o teste do catálogo, que já falhava antes;
    - 2 que leem arquivos que só existem na pasta principal (`android/.../models`, `artifacts/`); na pasta principal, passam (14/14).
  - Os testes rodaram com no máximo 3 arquivos ao mesmo tempo e 2 GB por processo, para não esgotar a RAM.

### "Adicionar link" (Google Drive) no Chrome
- **Link real** (pasta pública de e-books):
  - o botão está à vista (barra e Explorar);
  - colar o link → OK → tipo → Adicionar: o link foi salvo e continuou após recarregar;
  - o Google **recusa a chave atual no navegador** (`403 Permission denied on the service`); o site agora diz isso em palavras claras ("falta configurar a chave de acesso do Lumeo Web; seu link ficou guardado").
- **Fluxo completo** com as respostas do Drive simuladas no navegador de teste (uma pasta, uma subpasta "Ficção", um PDF real):
  - nome da pasta lido;
  - 2 livros sincronizados, um deles dentro da subpasta;
  - continuam após recarregar;
  - Baixar → Abrir → o leitor abriu o PDF, e o livro aparece na Biblioteca.
- O mesmo teste com o link real fica para quando a chave de navegador existir (§3.1).

### Balões de formatos diferentes em HQs importadas (motor do leitor, o mesmo do Android)

| Página | Reconhecidos | Ampliação |
|---|---|---|
| Página de teste com 5 formatos | **Elipse ✓, legenda retangular ✓, nuvem de pensamento ✓** · não reconhecidos: **caixa de cantos arredondados** e **grito em explosão** | ✓ |
| *Little Nemo*, 1905 (página real de jornal, domínio público) | 2 regiões de cerca de 10 balões; letreiro à mão lido com erros | ✗ no clique |
| *Little Nemo*, 1908 | 10 regiões, texto com muitos erros de leitura | ✗ no clique |

- **O que isso mostra:**
  - a prévia mostra exatamente o que o leitor da biblioteca mostraria, porque é o mesmo motor;
  - o motor foi feito para balões ovais, legendas e nuvens, e não reconhece caixas arredondadas, gritos nem letreiros antigos desenhados à mão.
- **O que fazer:**
  - melhorar o detector muda também o leitor do Android, então fica como **tarefa separada, com sua autorização**;
  - o balão de "grito" do próprio Estúdio também não amplia hoje, pelo mesmo motivo.

### Verificação de layout no Chrome
- `check-i18n-layout`:
  - 840 telas (4 idiomas, 2 temas, vários tamanhos);
  - **as mesmas 54 marcações no commit original `47ce000`**: títulos do player de audiolivros cortados no celular e a palavra "livro" nas páginas de teste em inglês;
  - nenhuma marcação nova.
- `check-responsive`: 1892 telas (11 aparelhos × 2 tamanhos de fonte × 2 idiomas), **0 problemas**.

### Chrome real (sem conta, biblioteca local)
- **Estúdio:**
  - HQ nova;
  - "Importar páginas" pelo seletor de arquivos de verdade, com um PDF de 3 páginas (A4, paisagem e quadrada): miniaturas, lista "1, 3", 2 páginas importadas na proporção 1,415;
  - depois CBZ + PNG alto + PNG largo "no fim": 7 páginas, nas proporções 1,42 · 1,00 · 1,50 · 1,50 · 0,67 · 3,00 · 0,57;
  - balão sobre a página importada (camada base travada);
  - **Visualizar:** o leitor de HQs abre (8 páginas), vira a página com →, zoom de 150%, volta ao editor com as mesmas 7 páginas e o mesmo título;
  - Exportar → PDF baixado (8 páginas, 598 KB);
  - janela "Detalhes e capa".
- **Balões:** dois balões do Estúdio foram reconhecidos pelo motor do leitor, com o texto exato, e o primeiro ampliou ao clicar.
- **Páginas e larguras:**
  - Início, Biblioteca, Audiolivros, Estúdio, Premium, Configurações, Comunidade, Adicionar livro e Explorar;
  - em 390, 1280 e 1920 px de largura.
- **Drive:**
  - Explorar mostra a tela do Android;
  - "Mais" → "Adicionar link do Drive" abre o formulário;
  - ao ler a pasta pública, o Google recusa a chave atual no navegador (§3.1).

## 5. Estúdio simples (Etapa 10)

Detalhes em `docs/STUDIO.md` ("Estúdio simples"). Teste em Chrome real (sem tela), servidor de desenvolvimento e as respostas do Google Drive simuladas no navegador:

| Passo | Resultado |
| --- | --- |
| Início do Estúdio | Editor de HQs, Editor de livros, **Publicar obra pronta** |
| Barra do editor | Importar · Visualizar · Publicar · Mais |
| Ferramentas | Selecionar · Texto · Balão · Imagem · Apagar · Mais |
| PDF do dispositivo | 3 páginas no editor |
| Apagar | um traço cobre o texto da página com a cor do fundo; desfazer e refazer funcionam |
| Imagem da página | trocar, desbloquear e remover; desfazer devolve |
| Link do Drive (pasta com PDF e .txt) | só o PDF entra: 3 páginas |
| Chave recusada pelo Google | mensagem própria, sugerindo "Do dispositivo" |
| Publicar | envio automático desativado, com o motivo (falta o login do Google na web) |
| Publicar pelo link | nome de autor pedido na primeira obra; link fechado é recusado; link aberto vai para moderação |
| Livro + EPUB | 3 capítulos com título |
| HQ + EPUB | 2 páginas, cada uma com sua proporção |
| Chave do Drive | sempre no cabeçalho, nunca na URL, sem login do Google |

**Layout:** 4 idiomas × celular (390 px) e notebook (1280 px), com o início, o editor, Importar e Publicar: sem rolagem lateral e sem erros no console.

**Regressão:** 1979 de 1979 testes passam, numa cópia limpa (sem `artifacts/` e sem os modelos do Android). As 7 falhas antigas foram corrigidas pela causa, sem desligar testes:
- **Capas do catálogo:** o teste procurava a regra antiga; desde `025e9e1` e `3159b55` a redução para 92% fica na moldura da capa do Explorar.
- **Aviso do modelo de balões:** cópia versionada em `tests/fixtures/models/`. Onde o app tem o arquivo, ele precisa ser idêntico ao da cópia; onde há o modelo, o SHA-256 dele precisa ser o declarado.
- **Pacote da política (2 testes):** `scripts/PrivacyOnlyPackage.ts` monta o pacote; o script e o teste usam a mesma classe, e o teste o grava numa pasta temporária. O pacote gerado é idêntico, byte a byte, ao anterior.
- **Fila de moderação (4 testes):** o banco marca a fila com a hora real (`now()`) e o teste usava um relógio fixo em 2026-12-02 12:00 UTC; depois desse horário, os trabalhos ficavam "no futuro" para o worker. O teste agora usa `WallClock`: a hora real, que ainda pode ser adiantada, como em produção.
