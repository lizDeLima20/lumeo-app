# Estúdio Lumeo: editor de HQs, editor de livros e IA

O Estúdio é a área de **criação** do Lumeo. Nele a pessoa escreve os próprios livros e roteiriza as próprias HQs no celular, e pode pedir ajuda à IA dela (Claude ou ChatGPT).

Este documento descreve a base já pronta, como as peças se encaixam e o que falta para cada próxima etapa.

> **Isolamento.** O Estúdio não lê nem altera a biblioteca, os leitores (livro, HQ, PDF), os audiolivros, o Drive, o Premium nem os anúncios. Ele guarda tudo dentro do namespace **da conta**, em chaves próprias (`lumeo:<conta>:studio:*` e `lumeo:<conta>:studio-ai:*`). Assim outra conta no mesmo celular não vê os projetos nem a chave, e a exclusão de conta que já existe (`cleanAccountBrowserData`) apaga tudo do Estúdio junto. Fora de `src/studio/` e `src/views/studio/`, as únicas mudanças são de ligação: a rota, o cartão no Início, a folha de estilo e os textos.

---

## 1. Onde aparece

| Lugar | O que a pessoa vê |
|---|---|
| **Início** (abaixo de "Sua próxima história está aqui" e do livro "Minha biblioteca") | Cartão **Estúdio Lumeo · Crie suas próprias histórias**, com os botões **Criar HQ** e **Escrever livro**. Tocar no título abre o Estúdio. |
| Rota `/studio` | Hub: os dois editores, a conexão com a IA e a lista **Seus projetos**. |
| Rota `/studio?project=<id>` | O editor do projeto (livro ou HQ). |

Os botões do Início criam o projeto e abrem o editor direto. Se a pessoa sair sem escrever nada e sem mudar o nome, o projeto vazio é apagado sozinho, para a lista não acumular projetos "sem título".

## 2. Arquitetura (orientada a objeto)

```
src/studio/
├── LumeoStudio.ts                 Fachada: projetos + conexão de IA + assistente (uma por conta)
├── domain/                        Modelo puro, sem DOM e sem armazenamento
│   ├── StudioProject.ts           Classe abstrata (id, título, datas, toRecord, isBlank, plainText)
│   ├── BookProject.ts             BookProject → BookChapter[]
│   ├── ComicProject.ts            ComicProject → ComicPage[] → ComicPanel[] → ComicBalloon[]
│   │                              ComicPageLayout (1 quadro, 2 faixas, 3 faixas, grade 2×2, destaque + 2)
│   └── StudioProjectFactory.ts    O único lugar que sabe qual classe é cada tipo
├── persistence/
│   └── StudioProjectRepository.ts Lista, abre, salva e exclui (StorageAdapter, "<conta>:studio")
└── ai/
    ├── AiTypes.ts                 AiProvider (interface), AiRequest, AiReply, AiError
    ├── providers/
    │   ├── HttpAiProvider.ts      Base abstrata: POST JSON, erros HTTP → AiError
    │   ├── AnthropicProvider.ts   Claude (Messages API)
    │   └── OpenAiProvider.ts      ChatGPT (Chat Completions API)
    ├── AiProviderCatalog.ts       Provedores, modelos sugeridos, página da chave
    ├── AiConnectionStore.ts       Guarda a conexão no aparelho ("<conta>:studio-ai")
    ├── AiConnectionService.ts     Conecta (testando a chave), desconecta, entrega o provedor
    ├── AiAccountLogin.ts          "Entrar com a conta" (ver seção 4)
    └── StudioAssistant.ts         Pedidos de escrita: continuar texto, ideias, roteiro de página

src/views/studio/
├── StudioView.ts                  Rota "studio": hub ou editor
├── StudioEditor.ts                Base abstrata dos editores: barra, título, autosave, caixa da IA
├── BookEditor.ts                  Capítulos (abas), título, texto, contagem de palavras
├── ComicEditor.ts                 Páginas, layout, quadros, balões
├── AiAssistPanel.ts               Caixa da IA: ideia, ações, sugestão com Inserir/Aplicar/Descartar
├── AiConnectionDialog.ts          "Conectar sua IA"
└── StudioDom.ts                   Ajudantes de DOM, tradução e mensagens de erro

src/styles/studio.css              Todo o visual do Estúdio (só tokens de cor do app: claro e escuro)
src/i18n/locales/studio.ts         Textos em pt-BR, pt-PT, en-US e es
```

### Responsabilidades

- **Domínio** (`domain/`): só regras. Ex.: um livro sempre tem ao menos um capítulo; uma página sempre tem tantos quadros quanto o layout pede; ao trocar para um layout menor, os quadros preenchidos são mantidos. Cada classe se transforma em registro (`toRecord`/`toJSON`) e volta (`fromRecord`/`fromJSON`), lendo dados antigos ou estragados sem quebrar.
- **Persistência** (`persistence/`): recebe qualquer `StorageAdapter`. Hoje usa o `StorageService` do app (localStorage com fallback em memória). Um adaptador IndexedDB pode entrar sem mudar mais nada (seção 6).
- **IA** (`ai/`): os editores pedem ao `StudioAssistant`, que pede ao `AiConnectionService` o provedor atual. Nenhuma tela vê a chave.
- **Telas** (`views/studio/`): `StudioEditor` faz o que os dois editores compartilham (autosave 0,7 s depois de cada mudança e ao sair); cada subclasse só desenha o próprio conteúdo e declara as próprias ações de IA.

### Registro salvo (versão 1)

```json
{ "schema": 1, "id": "…", "kind": "book" | "comic", "title": "…",
  "createdAt": "ISO", "updatedAt": "ISO", "content": { "chapters": [...] } | { "pages": [...] } }
```

O campo `schema` existe para migrações futuras (por exemplo, quando os quadros ganharem desenho).

## 3. IA: Claude e OpenAI

| Provedor | API | Autenticação | Modelos sugeridos |
|---|---|---|---|
| Claude (Anthropic) | `POST https://api.anthropic.com/v1/messages` | `x-api-key`, `anthropic-version: 2023-06-01`, `anthropic-dangerous-direct-browser-access: true` | `claude-opus-5-5` (padrão), `claude-sonnet-5-5`, `claude-haiku-5-5` |
| ChatGPT (OpenAI) | `POST https://api.openai.com/v1/chat/completions` | `Authorization: Bearer <chave>` | `gpt-5` (padrão), `gpt-5-mini` |

- **A chave é da pessoa** e vai direto do celular para o provedor. O Lumeo não tem servidor no meio e não paga nem cobra pelo uso.
- **Antes de salvar**, a chave é testada com um pedido mínimo; uma chave recusada nunca é guardada. Uma chave sem o prefixo do provedor (`sk-ant-` ou `sk-`) é recusada antes de qualquer pedido.
- **O autor manda.** As instruções pedem que a IA mantenha a voz, os personagens e as escolhas da pessoa. Nada do que a IA escreve entra no projeto sem a pessoa tocar em **Inserir** ou **Aplicar nos quadros**.
- **Idioma:** a IA responde no idioma escolhido no Lumeo.
- **Contexto:** o assistente envia o texto da obra (até cerca de 24 mil caracteres, a partir do fim, a parte mais próxima do que está sendo escrito).
- **Modelos:** os nomes mudam com o tempo. O campo **Modelo** do diálogo aceita qualquer nome que o provedor aceite; os padrões ficam em `AiProviderCatalog.ts`.

### Ações já disponíveis

| Editor | Ação | Resultado |
|---|---|---|
| Livro | **Continuar o texto** | 2 a 4 parágrafos novos, mostrados para aprovação; **Inserir** adiciona ao fim do capítulo. |
| Livro | **Ideias para o capítulo** | 5 caminhos possíveis, só para leitura. |
| HQ | **Roteirizar a página** | Um roteiro com exatamente o número de quadros do layout (descrição + balões, em JSON lido de forma tolerante); **Aplicar nos quadros** preenche a página. |

Cada ação aceita uma **ideia** opcional ("a heroína descobre um mapa escondido") e pode ser **cancelada** no meio.

## 4. "Entrar com a conta" (login como no VS Code)

**A situação hoje:** nem a Anthropic nem a OpenAI oferecem a apps de terceiros um login que devolva um token para usar a API. O "login" do Claude Code e do Codex pertence a essas ferramentas da própria Anthropic e da própria OpenAI. Ele não está aberto para outros apps, e os termos das duas empresas não permitem reaproveitar a assinatura (Claude Pro/Max, ChatGPT Plus) dentro de outro produto.

**O que o Lumeo faz:** a opção **Entrar com a conta** existe e funciona do jeito permitido. O botão **Entrar e criar chave** abre a página oficial do provedor no navegador (`console.anthropic.com/settings/keys` ou `platform.openai.com/api-keys`). A pessoa entra com a própria conta, cria a chave e cola no Lumeo.

**O caminho já está preparado no código:** `AiAccountLogin` é uma interface.

- `KeyPageAccountLogin` é a implementação usada hoje (abre a página da chave).
- `UnavailableOAuthLogin` reserva o lugar do OAuth de verdade.
- `AiCredential` já tem o formato `{ method: "account", accessToken, expiresAt }`.

Quando um provedor abrir OAuth para apps de terceiros, basta escrever um `OAuthAccountLogin` (PKCE, com retorno pelo deep link do app) que devolva essa credencial. Os editores e o assistente não mudam.

**Alternativa com login de verdade, sem depender dos provedores:** um proxy em Cloud Functions (o projeto já usa Firebase). A pessoa entra com a conta Lumeo (Google), e a função chama Claude ou OpenAI com a chave **do Lumeo**, com limite por usuário (por exemplo, incluso no Premium). Seria um terceiro `AiProvider` (`LumeoProxyProvider`) com o mesmo contrato.

## 5. Bibliotecas sugeridas para as próximas etapas

| Para quê | Sugestão | Por quê |
|---|---|---|
| Texto rico no editor de livros (negrito, itálico, títulos, citações) | **TipTap** (`@tiptap/core` + `@tiptap/starter-kit`, sobre ProseMirror) | Sem framework, funciona bem em WebView, tem JSON próprio fácil de guardar em `BookChapter`. Alternativa: **Lexical**. |
| Desenhar nos quadros da HQ (traço, formas, balões arrastáveis, imagens) | **Konva** (`konva`) | Canvas com camadas, toque e pinça no celular, exporta PNG e JSON por quadro. Alternativa: **Fabric.js**. |
| Exportar o livro | O próprio Lumeo já lê EPUB e PDF: um exportador EPUB (`jszip` + OPF/XHTML) permite abrir a obra no leitor do app. | Reaproveita o que já existe, sem mudar o leitor. |
| Exportar a HQ | CBZ (`jszip` com as páginas em PNG geradas pelo Konva) | O leitor de HQ do Lumeo já abre CBZ. |
| IA | `fetch` puro (atual) ou os SDKs oficiais **`@anthropic-ai/sdk`** e **`openai`** | O `fetch` não pesa no app e não carrega nada antes do Estúdio abrir. Os SDKs podem substituir `HttpAiProvider` sem mudar os editores. Se um dia houver streaming (texto aparecendo aos poucos), os SDKs ajudam. |

Nenhuma dessas bibliotecas foi instalada ainda: a base atual não tem dependência nova.

## 6. Segurança da chave

- Hoje a chave fica no armazenamento local do WebView (só o app acessa), dentro do namespace da conta. Ela nunca entra em backup, sincronização ou diagnóstico do Lumeo, e é apagada com a conta.
- **Antes de publicar na Play Store:** mover a chave para o **Android Keystore** (por exemplo, `EncryptedSharedPreferences` com um plugin Capacitor pequeno). A única classe a mudar é `AiConnectionStore`.
- As mensagens de erro nunca mostram a chave nem a resposta bruta do provedor.
- Rever a **Política de Privacidade** (`src/i18n/PrivacyPolicyContent.ts`) antes de liberar o Estúdio para todos: o texto da obra é enviado ao provedor escolhido quando a pessoa usa a IA.

## 7. Próximos passos

1. **Arte nos quadros** (Konva): um `ComicPanelArt` com a cena em JSON, mais uma miniatura PNG; `schema: 2` no registro.
2. **Texto rico** no livro (TipTap), guardando o JSON do editor no capítulo.
3. **Exportar e ler no Lumeo:** livro → EPUB, HQ → CBZ, adicionados à biblioteca pelos importadores que já existem (sem mudar os leitores).
4. **Armazenamento IndexedDB** para obras grandes (um `StorageAdapter` novo passado ao `StudioProjectRepository`).
5. **Chave no Keystore** (seção 6) e **login** (seção 4) conforme os provedores permitirem.
6. **Streaming** das respostas da IA.
7. Decidir se o Estúdio será **Premium** ou livre (hoje é livre e marcado **Beta**).

## 8. Como adicionar um provedor de IA

1. Acrescente o id em `AiProviderId` (`AiTypes.ts`).
2. Crie a classe em `ai/providers/` estendendo `HttpAiProvider` (endpoint, headers, corpo e onde está o texto da resposta).
3. Registre no `AiProviderCatalog` (rótulo, página da chave, modelos, prefixo da chave).
4. Inclua o id em `AiConnectionStore.valid` e um teste em `tests/Studio.test.ts`.

## 9. Testes

- `tests/Studio.test.ts`: modelo de livro e HQ, roteiro da IA lido com tolerância, repositório (salvar, listar, reabrir, excluir, registro estragado), chamadas aos dois provedores com `fetch` falso (URL, cabeçalhos, corpo), erros 401/429/500/sem rede, conexão sem chave, os 4 idiomas e a entrada no Início.
- `npm run test:i18n-layout`: telas `home`, `studio`, `studioBook`, `studioComic` e `studioAi` nos 4 idiomas, temas claro e escuro, celular, celular pequeno e tablet (texto cortado, fora da tela, rolagem horizontal, palavras de outro idioma).
