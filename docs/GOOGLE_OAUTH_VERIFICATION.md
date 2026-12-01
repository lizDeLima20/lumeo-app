# Verificação OAuth do Google (Drive) com lumeoreader.com

**Objetivo:** tirar o aviso "O Google não verificou este app" e o limite de 100 usuários novos, **sem custo recorrente de avaliação de segurança externa**, se as regras do Google permitirem.

**Nada aqui foi publicado ou alterado no Google Cloud.** Documentação oficial consultada em 30/11/2026: lista de fontes no fim.

## 1. Situação atual (diagnóstico)

| Item | Na versão de produção (AAB v1.6‑14) |
|---|---|
| Projeto Google Cloud / Firebase | `lumeo-leitor` (número 168765148613) |
| Login | Firebase com Google: só perfil e e-mail (não sensíveis) |
| Drive | **`drive.readonly`**, um escopo **restrito** |
| Quando o aviso aparece | Só ao adicionar uma **pasta privada**. Pastas "qualquer pessoa com o link" são lidas por chave de API pública, sem OAuth |
| Arquivos e tokens do Drive | Ficam no aparelho (Drive → celular). Nenhum token vai ao servidor |
| IDs do Drive no servidor | A função de recompensas recebe o **ID da pasta paga** e o **ID do arquivo do capítulo de audiolivro** e guarda só o SHA-256 deles |

**Regras oficiais que importam:**
- Escopos restritos exigem verificação. O Google diz: *"If you store or transmit restricted scope data on servers, then you need to complete a security assessment."*
- Essa avaliação (CASA) é **anual**, feita por laboratório autorizado. O Google não publica o preço.
- A documentação **não tem** exceção do tipo "os dados ficam só no aparelho".
- **`drive.file` não é sensível.** Ele não passa pela revisão de escopo restrito e não tem avaliação de segurança; basta a verificação da marca (gratuita).

## 2. Caminho recomendado: `drive.file` com o seletor oficial do Google

Se der certo, acaba de vez com o aviso, o limite de 100 e a avaliação anual.

- **Android:** a biblioteca que o app **já usa** (`play-services-auth` 21.6.0) tem o seletor oficial:
  - `AuthorizationRequest` com `drive.file` e `setOptOutIncludingGrantedScopes(true)`;
  - os parâmetros `PICKER_OAUTH_TRIGGER`, `PICKER_ALLOW_FOLDER_SELECTION`, `PICKER_ALLOW_MULTIPLE` e `PICKER_MIMETYPES`;
  - os IDs escolhidos voltam em `getTokenResponseParams()`.
  - Nenhuma dependência nova.
- **Site:** o Google Picker (JavaScript) com `drive.file`.
- **A dúvida que decide:** a documentação **não diz** se escolher uma **pasta** no seletor dá ao app acesso aos arquivos e subpastas **dentro** dela.
  - Se der, a importação de coleções inteiras (pastas, subpastas, livros, HQs, audiolivros) funciona com `drive.file`.
  - Se não der, o `drive.file` só serve para arquivos escolhidos um a um.
- **Para responder isso, o protótipo isolado da seção 5.**

**Se o protótipo confirmar** o acesso ao conteúdo das pastas:
1. Uma versão nova do app passa a pedir `drive.file` pelo seletor no lugar de `drive.readonly`. O fluxo atual de importação continua igual até essa versão.
2. Pastas privadas já adicionadas: na primeira sincronização depois da atualização, o app pede para a pessoa escolher a pasta de novo no seletor (uma vez por pasta).
3. Depois de todos migrarem, `drive.readonly` sai da tela de consentimento.
4. **Custos e riscos:** desenvolvimento, testes e uma versão nova; nenhuma avaliação externa. O risco é a reescolha das pastas antigas incomodar quem já usa o app.

**Se não confirmar:** o caminho é a seção 3.

## 3. Caminho alternativo: verificar o `drive.readonly`

Vale para a **versão atual, sem AAB novo**. O Google diz que, verificado, *"the unverified app screen is removed from your client"*. A versão instalada não muda de escopo, então deve se beneficiar.

**Requisitos (oficiais):**
- **Marca verificada:** página inicial e Política de Privacidade **no mesmo domínio verificado** (lumeoreader.com, seção 4).
- **Justificativa** em inglês, explicando *por que escopos menores não servem*. Este é o ponto fraco: com o seletor de pastas para Android existindo, o Google pode responder que `drive.file` basta.
- **Tipo de app permitido** para escopos restritos do Drive. Um leitor que importa a biblioteca pessoal pode se enquadrar em "produtividade", mas a decisão é do Google.
- **Vídeo de demonstração** (YouTube, não listado) mostrando:
  - o fluxo inteiro;
  - a tela de consentimento **em inglês**, com o ID do cliente OAuth visível;
  - o uso do escopo.
- **Uso limitado dos dados Google:** nenhuma transferência de dados do Drive para publicidade. Por isso o evento "primeira coleção importada" da Meta foi retirado (seção 7).
- **Avaliação de segurança (CASA):** exigida se dados de escopo restrito são guardados ou transmitidos em servidores. Duas medidas reduzem a exposição:
  1. O servidor do Lumeo nunca tem tokens do Drive e não consegue acessar o Drive de ninguém.
  2. Com a minimização da seção 6, nem os IDs saem do aparelho.
  - Mesmo assim, a decisão final é do Google; prepare-se para a possibilidade de exigirem.
- **Prazos:** marca, 2 a 3 dias úteis; escopo restrito, "várias semanas"; CASA, anual, se exigida.

## 4. Procedimento com lumeoreader.com (vale para os dois caminhos)

Feito por um dono ou editor do projeto `lumeo-leitor`:

1. **Search Console:** adicionar a propriedade de **domínio** `lumeoreader.com` e verificar pelo registro **TXT** no DNS (na Vercel: Domains > lumeoreader.com > DNS).
2. **Publicar o site** (com sua autorização):
   - `https://lumeoreader.com/`: página inicial pública (`public/home.html`, servida na raiz pelo `middleware.ts`; também em `/sobre`);
   - `https://lumeoreader.com/privacy`: a Política de Privacidade, que já existe no mesmo projeto Vercel;
   - `https://lumeoreader.com/excluir-conta`: exclusão de conta.
3. **Confirmar na prévia da Vercel, antes de produção:**
   - a raiz de lumeoreader.com mostra a página inicial;
   - a raiz de lumeo-livros.vercel.app continua com o app.
   - Se o middleware não se comportar, use `https://lumeoreader.com/sobre` como página inicial no Google.
4. **Google Auth Platform > Branding:**
   - nome **Lumeo**, logo (`public/icons/icon-512.png`) e e-mail de suporte;
   - página inicial `https://lumeoreader.com/`;
   - Política de Privacidade `https://lumeoreader.com/privacy`;
   - domínios autorizados: `lumeoreader.com`, **mantendo** `lumeo-livros.vercel.app` e `lumeo-leitor.firebaseapp.com`.
5. **Data Access:** declarar só os escopos usados: `drive.readonly` (caminho 3) ou `drive.file` (caminho 2), com a justificativa e o vídeo.
6. **Verification Center:** enviar. A marca é verificada primeiro.
7. **A Política de Privacidade deve citar o escopo usado e o uso limitado dos dados Google.** A atual já cita `drive.readonly` e "Limited Use". Se migrar para `drive.file`, atualize nos 4 idiomas.

## 5. Protótipos isolados (não fazem parte do app nem do site)

**Web: o Google Picker com `drive.file`** (pasta `prototypes/drive-file-probe/`)
- Rodar com `npx vite prototypes/drive-file-probe --port 5174 --strictPort` e abrir `http://localhost:5174`.
- Precisa de:
  - um cliente OAuth web com origem autorizada `http://localhost:5174`;
  - uma chave de API do navegador;
  - o número do projeto;
  - a **API Google Picker** ativada.
- **Use um projeto Google Cloud de teste**, não o `lumeo-leitor`, para não mexer na tela de consentimento de produção. O resultado vale para qualquer projeto, porque a concessão do `drive.file` é por projeto.
- Escolha uma **pasta privada** com subpastas, livros (EPUB/PDF), HQs (CBZ/CBR) e audiolivros (MP3/M4B).
- O relatório mostra só contagens e códigos HTTP:
  - "arquivos listados > 0" com conteúdo lido: **o `drive.file` serve para coleções**;
  - "arquivos listados = 0": não serve.

**Android: o seletor oficial e o seletor nativo do Android** (tela `DrivePickerProbeActivity`)
- Só entra num APK de teste (`-PlumeoDrivePickerProbe=true`). AAB é recusado, e a combinação com o diagnóstico de vídeos premiados também.
- Ganha um ícone próprio, "Lumeo · protótipo drive.file", com tarefa própria. Não toca na biblioteca, no login nem nos tokens do app.
- Testa:
  1. **Google Picker, pastas (`drive.file`):** o mesmo relatório do web.
  2. **Seletor do Android, modo pasta:** se o app Google Drive oferece pastas e deixa ler os arquivos sem escopo nenhum (o relatório mostra o provedor).
  3. **Seletor do Android, modo arquivos:** leitura de arquivos escolhidos um a um.
- **Gerar o APK de teste depende da sua autorização.**

**Avaliação do seletor nativo do Android:**
- **Vantagem:** não usa escopo do Google, então nenhuma verificação.
- **Ponto em aberto:** a documentação do Android não diz se o provedor do Google Drive suporta o modo pasta. O protótipo mostra.
- **Mesmo que funcione, há limites:**
  - funciona só no Android, não no site;
  - o acesso se perde se o arquivo for movido;
  - não há como baixar só os metadados nem fazer a sincronização incremental que o app faz hoje;
  - arquivos grandes passam pelo app Google Drive do aparelho.
- É uma **alternativa complementar** (por exemplo, para arquivos avulsos), não substituto da biblioteca do Drive.

## 6. Menos dados do Drive no servidor (recompensas)

- **Hoje:** o app envia `link:<ID da pasta>` e `audio:<ID do arquivo>`. O servidor guarda só `sha256("lumeo-link:" + id)`.
- **Proposta (já implementada no servidor, não publicada):**
  - o app passa a enviar `link:~<sha256>` e `audio:~<sha256>`, feitos no celular (`src/monetization/DriveRewardIds.ts`, ainda **não ligado**);
  - o servidor novo (`linkKeyOf`, `audioChapterKeyOf`) aceita as duas formas e chega na **mesma chave**, então nada pago antes é cobrado de novo;
  - o servidor **atual** recusa o `~` com erro, em vez de gravar uma chave errada.
- **Ordem de implantação:**
  1. publicar a função `rewards` nova;
  2. lançar uma versão do app que use `DriveRewardIds`.
- **Resultado:** nenhum ID do Drive sai do aparelho; o servidor recebe só hashes, que ele já guardava.

## 7. Meta e uso limitado dos dados Google

- O evento "primeira coleção importada" foi **retirado** do app e da lista permitida até confirmar a conformidade.
- Os eventos que ficam (instalação, abertura, cadastro, Premium) não usam nenhum dado do Google Drive.

## 8. Custos e riscos

| Caminho | Precisa de AAB? | Custo recorrente | Risco principal |
|---|---|---|---|
| `drive.file` com o seletor (se o protótipo confirmar) | Sim | Nenhum (só a verificação da marca, gratuita) | Pedir para escolher de novo as pastas privadas antigas |
| Verificar o `drive.readonly` | Não | Avaliação CASA anual, se exigida (preço não publicado pelo Google; cotar com laboratórios autorizados) | Recusa porque o `drive.file` bastaria; semanas de revisão |
| Só compartilhamento "qualquer pessoa com o link" (paliativo) | Não | Nenhum | Deixa as pastas acessíveis a quem tiver o link |

**Fontes oficiais** (lidas em 30/11/2026):
- `developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification`
- `.../sensitive-scope-verification`
- `.../brand-verification`
- `support.google.com/cloud/answer/13464325` (escopos restritos)
- `.../13465431` (avaliação de segurança)
- `.../7454865` (apps não verificados)
- `.../13464321` (requisitos)
- `.../13464323` (quando não é preciso verificar)
- `developers.google.com/workspace/drive/api/guides/api-specific-auth` (classificação dos escopos do Drive)
- `developers.google.com/workspace/drive/picker/guides/overview` e `.../desktop-mobile-picker` (seletor para Android)
- `developers.google.com/identity/protocols/oauth2/policies` (WebView)
- `developer.android.com/training/data-storage/shared/documents-files` (seletor nativo)
- `appdefensealliance.org/standards/casa`
