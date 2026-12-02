# Estúdio Lumeo: editor de HQs e editor de livros

> **Atualização (Lumeo Web, etapa 4):** as HQs e as capas agora são editadas no **editor visual** (Konva, página por página), e o PDF de livro sai com **texto selecionável** (pdf-lib). Detalhes em [LUMEO_WEB.md](LUMEO_WEB.md#etapa-4-estúdio-visual-konva-e-pdf-lib). O que segue descreve a base sobre a qual ele foi construído.

O Estúdio é a área de **criação** do Lumeo. Nele o autor escreve livros e monta HQs no computador ou no celular: importa imagens, monta páginas, faz a capa e exporta em **PDF, EPUB ou CBZ**. Depois pode publicar a obra na [Comunidade Lumeo](COMMUNITY.md).

> **Sem IA paga.** A integração com ChatGPT/Claude foi removida. O Estúdio não chama nenhuma API de IA e não guarda nenhuma chave. O teste `tests/Studio.test.ts` falha se uma chamada desse tipo voltar ao código.

> **Isolamento.** O Estúdio não lê nem altera a biblioteca, os leitores, os audiolivros, o Drive, o Premium nem os anúncios.

---

## 1. Onde aparece

| Lugar | O que a pessoa vê |
|---|---|
| Menu lateral | **Estúdio do autor**, uma entrada discreta. |
| Comunidade → **Minhas obras** | **+ Novo livro**, **+ Nova HQ**, **Editar no Estúdio** e **Abrir o Estúdio**. |
| Rota `/studio` | Hub: os dois editores e a lista **Seus projetos**. |
| Rota `/studio?project=<id>` | O editor do projeto. |

Se o autor sair sem escrever nada, sem imagem e sem mudar o nome, o projeto vazio é apagado sozinho.

## 2. O que cada editor faz

**Editor de livros**
- Capítulos em abas, que podem ser reordenados (‹ ›).
- Título e texto de cada capítulo, com contagem de palavras.
- Salva sozinho 0,7 s depois de cada mudança e ao sair.

**Editor de HQs**
- Páginas com 5 layouts: 1 quadro, 2 faixas, 3 faixas, grade 2×2 e destaque + 2.
- Cada quadro pode ter:
  - uma **imagem do aparelho**, que preenche o quadro ou aparece inteira;
  - a descrição do que mostra;
  - balões de fala, pensamento ou recordatório.
- **Importar páginas**: várias imagens de uma vez, uma página inteira por imagem (para quem desenha em outro app).
- As páginas podem ser reordenadas.

**Nos dois editores**
- **Autor (nome artístico)**.
- **Capa**: 4 temas de cor, uma imagem opcional e "escrever título e autor na capa", com prévia.
- **Exportar** em PDF, EPUB ou CBZ (CBZ só para HQ).

## 3. Arquitetura (orientada a objeto)

```
src/studio/
├── LumeoStudio.ts                 Fachada por conta: projetos, imagens, importador, exportador
├── domain/                        Modelo puro (sem DOM, sem armazenamento)
│   ├── StudioProject.ts           Base: título, autor, capa (StudioCoverData), imageIds(), toRecord()
│   ├── BookProject.ts             BookProject → BookChapter[] (mover, remover, contar palavras)
│   ├── ComicProject.ts            ComicProject → ComicPage[] → ComicPanel (imageId, fit) → ComicBalloon[]
│   └── StudioProjectFactory.ts    Registro → classe certa
├── persistence/StudioProjectRepository.ts   Projetos em lumeo:<conta>:studio:*
├── media/
│   ├── StudioImageStore.ts        Imagens em IndexedDB "lumeo-studio-<conta>" (memória nos testes)
│   └── StudioImageImporter.ts     JPEG/PNG/WebP, até 25 MB, reduz para no máximo 2400 px
├── render/
│   ├── PageGeometry.ts            Onde cada quadro fica, encaixe de imagem, quebra de linhas (puro)
│   ├── BookPaginator.ts           Livro → páginas A5 (puro, testado sem navegador)
│   └── StudioRenderer.ts          Desenha em canvas: páginas de HQ, capa e páginas de livro → JPEG
└── export/
    ├── PdfWriter.ts               PDF escrito à mão (páginas JPEG), sem biblioteca nova
    ├── ArchiveWriters.ts          CbzWriter (ComicInfo.xml) e EpubWriter (EPUB 3; HQ em layout fixo)
    ├── StudioExportService.ts     Projeto → arquivo (formatos por tipo, nome seguro)
    └── StudioFileSaver.ts         Navegador: download. Android: compartilhamento do sistema

src/views/studio/                  StudioView (hub/editor), StudioEditor (base: capa + exportar),
                                   BookEditor, ComicEditor, StudioDom
android/.../LumeoStudioFilesPlugin.java   Grava o arquivo em cache/studio-exports e abre o compartilhamento
```

**Dependências:** nenhuma nova.
- Os arquivos zip (EPUB e CBZ) usam o `fflate`, que o projeto já tinha.
- O PDF é escrito à mão, com poucas dezenas de linhas.

## 4. Exportação

| Formato | Livro | HQ |
|---|---|---|
| **PDF** | Capa + páginas A5 desenhadas em canvas (texto como imagem, não selecionável) | Capa + uma página por página da HQ |
| **EPUB** | EPUB 3 com capítulos em XHTML (texto de verdade, ajustável no leitor) e capa | EPUB 3 de layout fixo, uma imagem por página |
| **CBZ** | — | Páginas `0001.jpg`… e `ComicInfo.xml` (o leitor de HQ do Lumeo abre CBZ) |

- **No Android** o arquivo vai para o **compartilhamento do sistema**: "Salvar em Arquivos", Drive, e-mail… A WebView não baixa links do tipo blob.
- **No navegador** é um download normal.
- **Para publicar**, o arquivo vai direto ao Drive do autor (ver [COMMUNITY.md](COMMUNITY.md)).

## 5. Privacidade e armazenamento

- Os projetos (texto) ficam em `lumeo:<conta>:studio:*`. As imagens ficam no IndexedDB `lumeo-studio-<conta>`.
- `cleanAccountBrowserData` (exclusão de conta) apaga os dois.
- Outra conta no mesmo aparelho não vê nada.
- Nada sai do aparelho sem o autor pedir: exportar, compartilhar ou publicar.

## 6. Limites conhecidos e próximos passos

1. **Texto rico** no livro (negrito, títulos). Sugestão: TipTap.
2. **PDF do livro com texto selecionável**: exigiria embutir uma fonte (biblioteca de PDF ou subset próprio). Hoje o EPUB é o formato de texto.
3. **Desenhar dentro do app** (camadas, pincel). Sugestão: Konva. Hoje a arte vem de imagens importadas.
4. **Posicionar balões livremente** sobre a imagem. Hoje ficam empilhados no topo do quadro.
5. **Adicionar à minha biblioteca** direto do Estúdio. Hoje: exportar e importar o arquivo.

## 7. Testes

- **`tests/Studio.test.ts`**:
  - ausência de IA;
  - livro, HQ e capa;
  - geometria dos quadros e paginação;
  - importação de imagens;
  - PDF (objetos e xref conferidos), CBZ e EPUB (mimetype primeiro e sem compressão);
  - nomes de arquivo, isolamento por conta e os 4 idiomas.
- **`android/.../LumeoCommunityPluginTest.java`**: o plugin de arquivos só aceita PDF, EPUB e CBZ com nomes seguros.
- **`npm run test:i18n-layout`**: telas `studio`, `studioBook` e `studioComic` nos 4 idiomas, nos temas claro e escuro, em celular, celular pequeno e tablet.

## No computador (Lumeo Web)

O editor visual foi pensado primeiro para o computador, sem perder o celular e o tablet (mesmas funções, uma coluna).

| Recurso | Como usar |
|---|---|
| Zoom | Botões − / % / +, **Ctrl + roda do mouse** (ou pinça no trackpad), Ctrl + / Ctrl − / Ctrl 0 |
| Encaixe e guias | Ao arrastar, as bordas e o centro encaixam na página e nos outros elementos, com linhas-guia. **Alt** solta o encaixe. Girar com Shift encaixa de 45 em 45° |
| Posição na página | No painel do elemento: encostar à esquerda, centro, direita, topo, meio, embaixo |
| Modelos de página | "Adicionar quadros…": 1 quadro, 2 e 3 faixas, grade 2×2, destaque + 2 |
| Balões | A bolinha na ponta da cauda é arrastada até quem fala (um passo de desfazer) |
| Camadas | Lista com **mostrar/ocultar** (oculta não é desenhada nem exportada), travar, ordem |
| Copiar e colar | Ctrl+C, Ctrl+X, Ctrl+V, também entre páginas e projetos; Ctrl+D duplica |
| Imagens do computador | **Arrastar arquivos** para a página (sobre um quadro vazio, preenche o quadro) ou **colar** uma imagem copiada (Ctrl+V) |
| Páginas | Miniaturas **arrastáveis** para reordenar; nova, duplicar, mover, apagar, importar várias |
| Texto | Enter ou duplo clique escreve no lugar, na fonte do elemento |
| Salvar | Automático 0,7 s depois de cada mudança; **Ctrl+S** salva na hora |

**Fontes embutidas (SIL OFL, sem rede):** Literata (livro), Comic Neue (quadrinhos), Bangers (título de impacto) e Courier Prime (máquina de escrever), pelo `@fontsource` com versões fixas. Só o subconjunto latino (português e espanhol). Cada arquivo de fonte é baixado na primeira vez que um texto o usa e fica guardado pelo service worker. A exportação espera as fontes da página antes de desenhar.

**Livro com páginas ilustradas:** o editor de livros tem dois modos, **Texto** (capítulos, como antes) e **Páginas ilustradas** (o mesmo editor visual das HQs: ilustrações, folha de rosto, dedicatória ou um livro infantil inteiro). Na exportação: PDF com capa, páginas ilustradas e depois os capítulos em texto selecionável; EPUB com as ilustrações antes dos capítulos (o texto continua ajustável).

**Carregamento sob demanda:** os editores (`StudioEditors`) só carregam ao abrir um projeto; Konva e pdf-lib depois ainda. As telas da Comunidade também (`CommunityScreens`).

## Projetos privados no Google Drive

Os projetos do Estúdio podem ficar também na pasta **"Projetos privados"** do Google Drive do autor (Lumeo — Meu Feed), para começar no computador e continuar no celular: `src/studio/sync/StudioDriveSync.ts` (sincronização e conflitos) e `StudioCloud.ts` (conta padrão do Drive). Cada projeto é uma pasta com `projeto.json` e as imagens; nada é compartilhado e nada vai para o Supabase. Editado nos dois aparelhos, a outra versão vira uma cópia: nada se perde. Detalhes em [LUMEO_WEB.md](LUMEO_WEB.md), Etapa 7.

## Importar páginas e prévia no leitor (Lumeo Web, Etapa 9)

- **Importar páginas:**
  - PDF, PNG, JPG, WebP, CBZ e CBR, com escolha de páginas;
  - cada página guarda a própria proporção e resolução, e a arte vira a camada base travada.
- **Visualizar:**
  - abre a HQ no `ComicReaderView` da biblioteca, com o mesmo motor de balões, zoom e tela cheia;
  - nada vai para a biblioteca.
- **Balão de fala:** desenhado como elipse, para o leitor reconhecer e ampliar.

Detalhes: [LUMEO_WEB_PARIDADE.md](LUMEO_WEB_PARIDADE.md#2-estúdio).

## Estúdio simples (Lumeo Web, Etapa 10)

Só no navegador, no computador e no celular (`StudioUi.simple`). O Android mantém o Estúdio como era.

**Editor**
- Barra: **Importar · Visualizar · Publicar · Mais**. O salvamento é automático; "Mais" guarda Salvar agora, Exportar PDF/EPUB/CBZ e Detalhes e capa.
- Ferramentas com nome: **Selecionar, Texto, Balão, Imagem, Apagar, Mais**. Em "Mais" ficam Quadro, Forma, Pincel colorido e Modelo de página.
- O painel lateral mostra três linhas de "Como editar" e a cor da página. As camadas e os atalhos ficam dobrados.

**Apagar e pincel**
- Um traço feito com o mouse ou o dedo vira um elemento `paint` (`PaintEl`): pontos relativos à caixa, cor e largura.
- É desenhado por `drawElement`, o mesmo código das exportações, e cada traço é um passo de desfazer.
- "Apagar" pinta com a cor que mais aparece em volta do início do traço (`BackgroundColor`): o papel, não as letras. A cor pode ser trocada à mão.
- O traço é limitado a 2000 pontos (afinado, não cortado). Traços estragados são descartados ao ler o documento.

**Página importada (PDF de IA, CBZ, CBR, EPUB, imagem)**
- A imagem da página continua como base bloqueada. Em "Imagem da página…": **Trocar** (`replaceBase`), **Desbloquear para mover** e **Remover**. Textos, balões e traços ficam.

**Importar**
- Duas escolhas (`ImportSourceDialog`):
  - **Do dispositivo**;
  - **De um link do Google Drive**, arquivo ou pasta compartilhada como "qualquer pessoa com o link".
- O link é lido com a chave pública (`PublicDriveFiles`):
  - a chave vai só no cabeçalho `x-goog-api-key`, sem login do Google nem token;
  - no máximo 60 arquivos por pasta e 150 MB por arquivo;
  - cada recusa tem sua mensagem: sem chave, chave recusada, link fechado, inexistente, vazio, grande demais, sem rede.
- O EPUB é lido no navegador (`EpubReader`, com fflate, sem DOM):
  - no editor de HQ, as imagens das páginas na ordem de leitura (`EpubPageSource`);
  - no editor de livros, os capítulos de texto (título do primeiro cabeçalho; sumário, scripts e estilos ficam fora);
  - PDF, CBZ, CBR e imagens viram páginas ilustradas.

**Publicar** (`StudioPublication`, lógica sem DOM, e `StudioPublishDialog`)
1. **Sobre a obra:** título, sinopse (mínimo de 20 caracteres, exigido pela Comunidade), gênero, idioma e uso de IA. Na primeira obra, pede também o nome de autor, e o perfil é criado no envio.
2. **Arquivo da obra:**
   - **Enviar automaticamente para o meu Google Drive:** exporta, envia para "Lumeo — Meu Feed" (Meus Livros ou Minhas HQs) com a capa, compartilha para leitura e gera o link.
     - Usa a permissão `drive.file`: o Lumeo só toca nos arquivos que ele mesmo cria.
     - Aparece ativo só onde o login do Google para a web está configurado (`VITE_GOOGLE_CLIENT_ID` e a origem cadastrada no OAuth).
   - **Já tenho o link:** o link é conferido com a chave pública.
     - Fechado ou inexistente: é recusado.
     - Não conferível agora (sem chave ou com a chave recusada): segue, e a moderação confere.
     - Capa: a primeira página do próprio arquivo, pela miniatura do Drive, ou o link de uma imagem. Para uma pasta, a capa é obrigatória.
3. **Enviar para moderação.** Nada fica público antes do moderador. Publicar de novo atualiza a mesma obra.

No início do Estúdio, **Publicar obra pronta** publica um livro ou HQ que já está no Drive, pelo link. A sincronização de projetos com o Drive fica em "Mais opções".

**Testes:** `tests/StudioSimpleWeb.test.ts` (unitários) e o roteiro de Chrome em `docs/LUMEO_WEB_PARIDADE.md` §5.
