# Comunidade Lumeo: moderação automática no servidor

**Estado:** a **Fase 1 está implementada** (inspeção dos arquivos, regras, fila, re-verificação e "Ler" com verificação). Veja [LUMEO_WEB.md, etapa 6](LUMEO_WEB.md#etapa-6-moderação-automática-fase-1-nunca-publica-sozinha). Nada foi aplicado em produção nem implantado. Os classificadores de contexto, imagem e OCR ainda não foram instalados.

**Objetivo:** analisar livros e HQs publicados a partir do Google Drive antes da revisão humana: texto, imagens, balões (por OCR), capa e sinopse. Cada obra recebe uma classificação com motivos registrados, sem contratar APIs pagas de IA e sem guardar cópias das obras.

Base atual: [COMMUNITY.md](COMMUNITY.md). Hoje toda obra passa por revisão humana; nada é publicado sozinho.

---

## 1. Resumo da proposta

| Decisão | Proposta |
|---|---|
| Onde roda | Um **worker de moderação** separado (contêiner Node), fora das Edge Functions. As Edge Functions do Supabase não aguentam modelos nem OCR (seção 7). |
| Modelos | Open source, rodando na CPU do próprio worker com ONNX Runtime. Nenhuma API paga, nenhum dado enviado a terceiros. |
| O que reaproveita do Lumeo | `tesseract.js` (OCR), o detector de balões ONNX que o app já usa, a checagem de assinatura de arquivos, os limites anti-"zip bomb" do leitor de HQ, `pdfjs-dist`, `fflate`, `libarchive.js`, `sharp`. |
| Resultado | **aprovada**, **pendente de revisão** ou **rejeitada**, sempre com motivos e versão das regras e dos modelos. |
| Publicação automática | **Nunca** quando a análise for inconclusiva. Na fase 1, nem quando for limpa: a automação só ordena a fila do moderador (seção 5). |
| Arquivos | Processados em memória/tmpfs e apagados ao fim de cada tarefa. Guardam-se só pontuações, motivos, localização (página, quadro) e a "impressão digital" do arquivo. |
| Custo | De **R$ 0** (camada gratuita do Cloud Run, volume baixo) a cerca de **R$ 30/mês** (um VPS pequeno fixo). Seção 8. |

## 2. Fluxo

```
Autor: "Enviar para revisão"
   │
   ▼
Edge Function community ── status = 'pending' ── cria tarefa em community.moderation_jobs
   │                                                     │
   │                                     Worker de moderação (contêiner)
   │                                     1. pega a tarefa (FOR UPDATE SKIP LOCKED)
   │                                     2. metadados no Drive: existe? público? tamanho, tipo,
   │                                        md5Checksum, version  → impressão digital
   │                                     3. baixa para tmpfs com teto de tamanho
   │                                     4. proteção contra arquivo malicioso (seção 4)
   │                                     5. extrai: texto (PDF/EPUB), páginas e imagens,
   │                                        balões (detector ONNX) → OCR (tesseract)
   │                                     6. analisa: texto em contexto, imagens, capa,
   │                                        título/sinopse/notas de IA
   │                                     7. regras de decisão (versionadas) → aprovada / pendente / rejeitada
   │                                     8. apaga os arquivos temporários; grava resultado e motivos
   ▼
Fila do moderador, ordenada por risco, com os motivos e as páginas indicadas
   │
   ▼
Publicação (humana na fase 1; automática só para casos limpos e conclusivos, a partir da fase 2)
```

**Verificações contínuas** (o mesmo worker, por agendamento):
- **Obras publicadas**: a cada 6 horas, link ainda acessível e arquivo igual ao aprovado (seção 4.3).
- **Comentários novos**: em segundos (seção 6).

## 3. Análise de conteúdo

### 3.1 Texto (livros, balões, título, sinopse, notas, comentários)

**Contexto em vez de lista de palavras.** Uma lista de palavras proibidas erra nos dois sentidos: barra ficção legítima ("o vilão o ameaçou de morte") e deixa passar ofensa sem palavrão. A proposta:

- **Classificador de toxicidade multilíngue** (transformer, entende frase e contexto). Candidatos com licença aberta, a validar:
  - `unitary/multilingual-toxic-xlm-roberta` (Detoxify multilingual; pt, es, en; Apache-2.0; cerca de 280 MB em int8);
  - `citizenlab/distilbert-base-multilingual-cased-toxicity` (menor; cerca de 135 MB em int8).
- **Janelas com contexto**: o texto é analisado em trechos de cerca de 3 a 5 frases que se sobrepõem, nunca palavra solta. Num livro, cada trecho carrega o capítulo; numa HQ, os balões da mesma página entram juntos.
- **Categorias separadas, pesos diferentes conforme onde o texto aparece:**

| Onde | Palavrão / linguagem forte | Ataque a grupos (ódio) | Ameaça real a pessoa | Sexual explícito |
|---|---|---|---|---|
| Narrativa (livro, balões) | Permitido. No máximo marca "linguagem adulta" | Pendente (pode ser fala de vilão; humano decide) | Pendente | Pendente (classificação etária) |
| Título, sinopse, capa | Pendente acima de um limiar baixo (aparece no feed para todos) | Pendente/rejeitada se muito alto | Pendente | Pendente/rejeitada se muito alto |
| Comentários (falam com pessoas reais) | Oculto se dirigido a alguém | Oculto + fila | Oculto + fila | Oculto + fila |

- **Regras simples além do modelo** (rápidas, deterministas): links externos e encurtadores, telefone e e-mail (dados pessoais, golpes), texto repetido, CAPS em excesso. Elas podem rodar já na Edge Function.

### 3.2 Imagens (páginas, capa, imagens dentro do EPUB e do PDF)

- **Nudez e conteúdo sexual**: classificador ONNX aberto. Candidatos:
  - `Falconsai/nsfw_image_detection` (ViT, Apache-2.0);
  - modelos MobileNet do projeto `nsfwjs` (MIT, cerca de 10 MB).
- **Violência explícita e símbolos de ódio**: não há bom classificador aberto específico. A proposta é **CLIP em modo zero-shot** (ViT-B/32, MIT), comparando com descrições como "violência sangrenta" ou "símbolo de ódio". É impreciso, então só serve para **mandar para revisão**, nunca para rejeitar.
- **Arte desenhada ≠ fotografia**: esses modelos foram treinados sobretudo com fotos e erram mais em quadrinhos. Antes de confiar em qualquer limiar, é preciso calibrar com um **conjunto de teste de HQs rotuladas** (inclusive as do próprio catálogo do Lumeo). Até lá, imagem é sinal para a fila, não veredito.
- **Capa**: mais rígida que as páginas, porque aparece no feed para todos.

### 3.3 Balões por OCR (HQs)

- O app já traz o **detector de balões e texto** `comic_bubble_detector_v4s_int8.onnx` (RT-DETR, Apache-2.0, 11 MB). Ele roda no Android hoje e pode rodar no worker com `onnxruntime-node`.
- Ele recorta balões e texto solto; cada recorte vai para o **`tesseract.js`** (já é dependência), com os idiomas por, eng e spa (falta acrescentar spa).
- **Limites honestos**:
  - O OCR em letras de quadrinhos (manuscritas, inclinadas, onomatopeias) acerta parcialmente; estimativa a medir: 60 a 85 % dos balões.
  - Quando uma fração grande dos balões não for lida com confiança, a análise de texto daquela HQ conta como **inconclusiva** e a obra vai para revisão.

### 3.4 Duplicatas e plágio (limitado)

- Não existe detecção de plágio de verdade sem uma base de referência.
- Dá para detectar **cópia entre obras da própria Comunidade**: hash perceptual das páginas e das capas, e "shingles" (sequências de palavras) do texto. Uma obra muito parecida com outra já publicada vai para revisão.
- Denúncias de direitos autorais continuam humanas, com canal de notificação.

## 4. Proteção técnica

### 4.1 Arquivos maliciosos

O worker trata todo arquivo como hostil:

| Verificação | Como |
|---|---|
| Tipo real | Bytes iniciais (mesma lógica de `src/external/DriveFileSignature.ts`): PDF, ZIP (EPUB/CBZ) e RAR (CBR). Nome e MIME do Drive não bastam. |
| Tamanho | Teto antes de baixar (pelos metadados) e durante o download (corta ao passar), por exemplo 300 MB. |
| "Zip bomb" e caminhos perigosos | Os mesmos limites do leitor de HQ (`src/reader/comic/ComicArchiveSource.ts`): no máximo 3.000 entradas, 1 GB expandido, 50 MB por página, 18 Mpx por imagem, nada de `../` nem caminhos absolutos, razão de compressão suspeita. |
| PDF ativo | Recusar ou mandar para revisão PDFs com `/JavaScript`, `/OpenAction`, `/Launch`, `/EmbeddedFile`, `/RichMedia` ou `/XFA`, e PDFs criptografados (não analisáveis → pendente). |
| EPUB ativo | Marcar `<script>`, atributos `on*`, recursos externos (`http(s)://` em `src`/`href` de imagens e estilos) e `<iframe>`. O Lumeo já não executa scripts de EPUB, mas uma obra assim vai para revisão. |
| Imagens | Decodificadas com `sharp`/libvips com `limitInputPixels`; SVG recusado. |
| Antivírus (opcional) | ClamAV, gratuito e de código aberto; precisa de cerca de 1 GB de RAM para as assinaturas. Útil, mas não substitui as checagens acima. |
| Isolamento do worker | Usuário sem privilégios, sistema de arquivos só leitura com tmpfs para trabalho, rede de saída só para Google APIs e o banco, limites de CPU, memória e tempo **por tarefa** (proteção de produção; os testes automatizados não têm limite). |

### 4.2 Links inacessíveis

- Antes de tudo, `files.get` com os metadados: 404, 403 ("não compartilhado") ou cota excedida → resultado **pendente: link inacessível**, com aviso ao autor ("compartilhe como qualquer pessoa com o link: leitor").
- Link de pasta: lista os arquivos (até um teto, por exemplo 500) e analisa os formatos suportados.
- Obras publicadas cujo link deixou de funcionar ficam **ocultas** (novo status `unavailable`) até o autor corrigir. Não são removidas.

### 4.3 Alteração do arquivo depois da aprovação

O Drive informa, de graça e sem baixar o arquivo, `md5Checksum`, `version`, `size` e `modifiedTime`.

- **Impressão digital** = md5 + version + size. Numa pasta, o hash da lista ordenada (id, md5, version) dos arquivos.
- Ela é gravada em `works.approved_fingerprint` (a coluna já existe na migração).
- **Verificação periódica** (a cada 6 h): se mudou, a obra **sai do feed** e volta para análise e revisão.
- **Verificação na abertura** (recomendado): "Ler no Google Drive" passa a pedir o link ao servidor (`/work/open`), que confere a `version` no Drive (uma chamada leve, cerca de 100 ms) antes de entregar o link. Isso fecha quase toda a janela entre duas verificações periódicas.
- **Limite**: sem guardar cópia, sempre sobra uma janela pequena entre a troca do arquivo e a próxima verificação. A verificação na abertura reduz essa janela a quase zero para quem abre pelo Lumeo.

## 5. Decisão: aprovada, pendente ou rejeitada

Regras deterministas, versionadas (`rules_version`), aplicadas sobre os sinais.

| Resultado | Quando |
|---|---|
| **Rejeitada** (automática) | Só quando é certo e objetivo: arquivo inválido ou malicioso, formato não suportado, PDF com ação executável, "zip bomb", link de outro domínio, obra duplicada de outra já removida. |
| **Pendente de revisão** | Qualquer sinal acima do limiar de atenção; **qualquer análise inconclusiva** (OCR insuficiente, PDF criptografado, páginas não lidas, modelo com baixa confiança, tempo esgotado, erro); link inacessível; primeira obra do autor. |
| **Aprovada** (pré-classificação) | Todos os sinais abaixo dos limiares baixos **e** cobertura completa (todas as páginas e todo o texto analisados). |

**Implantação em fases:**
1. **Fase 1 (recomendada para começar).** A automação **não publica nada**. Ela rejeita só o tecnicamente certo e ordena a fila do moderador por risco, mostrando motivos e páginas. Os limiares são medidos com o que os moderadores decidirem.
2. **Fase 2.** Publicação automática só de obras "aprovadas" de autores com histórico (por exemplo, 3 obras já aprovadas por humanos e nenhuma denúncia procedente). As demais continuam na fila.
3. **Sempre.** Possível exploração sexual de menores **não é tratada pela automação**: bloqueio imediato da obra, nada guardado, encaminhamento humano e às autoridades, conforme a lei (no Brasil, canais como SaferNet/Polícia Federal). Isso precisa de orientação jurídica antes da Fase 1.

**Cada motivo registrado tem:**
- código (`text.threat`, `image.nudity`, `file.pdf_javascript`, `link.not_shared`…);
- pontuação e limiar;
- local (capítulo/página/quadro/balão);
- versão do modelo e das regras.

Nunca se guarda o trecho em si: o moderador abre o arquivo no Drive na página indicada.

## 6. Comentários, denúncias e bloqueios

- **Comentários**:
  - a Edge Function aplica na hora as regras simples (links, dados pessoais, repetição, limites por hora, que já existem);
  - em seguida o comentário fica **visível só para quem escreveu** ("verificando…") até o worker classificá-lo, em poucos segundos;
  - limpo → público; ofensivo dirigido a alguém → oculto e para a fila; inconclusivo → público, mas marcado para amostragem do moderador.
- **Denúncias**: já existem e são agrupadas por alvo. A automação passa a anexar a análise do conteúdo denunciado e a priorizar alvos com várias denúncias ou risco alto. Nenhuma remoção por denúncia é automática.
- **Bloqueio de usuários**: já existe entre pessoas. A automação acrescenta medidas graduais para reincidentes (comentários ocultos repetidos → pausa temporária para comentar), sempre revisáveis por moderador.

## 7. Limites técnicos (por que não nas Edge Functions)

| Restrição | Valor aproximado (conferir no plano atual do Supabase) | Consequência |
|---|---|---|
| CPU por requisição de Edge Function | cerca de 2 s | Um modelo de texto ou OCR de uma página já passa disso. |
| Memória da Edge Function | cerca de 256 MB | Modelos de 100 a 300 MB mais arquivos não cabem. |
| Tamanho do pacote da função | cerca de 20 MB | Não comporta os modelos. |

Por isso o worker é um processo à parte, com 2 a 4 GB de RAM e 2 vCPU.

**Tempo estimado por obra**, a medir no protótipo:
- livro de 300 páginas em EPUB: menos de 1 minuto;
- HQ de 50 páginas: 2 a 6 minutos (o OCR domina);
- teto por tarefa, por exemplo 20 minutos → estourou = pendente.

**Outros limites:**
- Classificadores erram com ironia, gíria, regionalismos (pt-BR × pt-PT) e arte desenhada.
- Ficção legítima tem violência e palavrões.
- Por isso a palavra final fica com humanos sempre que não houver certeza.

## 8. Custos (sem APIs pagas de IA)

| Item | Custo |
|---|---|
| Modelos (Detoxify/XLM-R, NSFW, CLIP, detector de balões, Tesseract) | R$ 0. Licenças abertas (Apache-2.0/MIT), a conferir uma por uma antes de usar. |
| Google Drive API (metadados e download de arquivos públicos) | R$ 0, dentro das cotas padrão. A chave de API fica **só no worker**, nunca no app. |
| Supabase | Sem mudança de plano: só linhas a mais no banco (tarefas e resultados, sem arquivos). |
| **Opção A: Google Cloud Run** (desliga quando não há tarefa) | Camada gratuita mensal (ordem de 180 mil vCPU-s e 360 mil GiB-s). A cerca de 5 min de 2 vCPU por HQ, cabem cerca de 300 HQs/mês sem custo; acima disso, centavos de dólar por obra. Preços a confirmar na página atual do Google Cloud. |
| **Opção B: VPS pequeno** (por exemplo 2 vCPU, 4 GB) | Fixo, cerca de R$ 25 a 35/mês; atende dezenas de obras por dia. |
| ClamAV (opcional) | R$ 0 (precisa de cerca de 1 GB de RAM a mais). |
| Desenvolvimento | Fase 1: cerca de 3 a 4 semanas de trabalho (worker, extração, modelos, regras, fila do moderador, testes e calibração). |

## 9. Privacidade

- **Nenhuma cópia permanente.** Cada arquivo existe só em tmpfs durante a tarefa e é apagado no fim, com ou sem erro. Os logs não têm conteúdo, só ids e códigos.
- **O que fica no banco**: impressão digital, pontuações, códigos de motivo, localização e versões. Tudo é apagado junto com a obra e com a conta (`eraseAccount`).
- **Processamento só no worker do Lumeo**: nada vai para serviços de terceiros, além de baixar o arquivo do próprio Drive do autor.
- **Antes da Fase 1**, a Política de Privacidade e os termos da Comunidade precisam dizer que as obras enviadas para publicação passam por análise automatizada e humana.

## 10. Mudanças previstas no código (quando autorizado)

| Peça | Mudança |
|---|---|
| Migração nova | `community.moderation_jobs` (fila), `community.moderation_results` (motivos, pontuações, versões), status `unavailable`, comentário `checking`. |
| `communityService.ts` | Criar a tarefa no envio; `/work/open` com verificação de versão; comentários em `checking`. |
| `moderation-worker/` (novo, Node 22) | Extração (pdfjs, fflate, libarchive), detector de balões + tesseract, classificadores ONNX (`onnxruntime-node`, `@huggingface/transformers` para tokenização), regras, verificações periódicas. |
| Telas | Moderador: motivos e páginas por obra, fila por risco. Autor: motivo legível e "link inacessível". |
| Testes | Arquivos maliciosos de exemplo (zip bomb, PDF com JS, EPUB com script, caminho `../`), links 403/404, troca de versão depois de aprovada, textos de ficção × assédio nos 4 idiomas, e calibração com conjunto rotulado. Sem limite de tempo ou memória nos testes. |

## 11. Para decidir

1. **Onde hospedar o worker**: Cloud Run (escala a zero) ou VPS (custo fixo).
2. **Quando liberar a Fase 2** (publicação automática), ou se ela vai existir.
3. **Classificação etária** (livre / +14 / +18) em vez de só aprovar ou rejeitar: muda o que "linguagem forte" e "conteúdo sexual" significam.
4. **Orientação jurídica** para conteúdo envolvendo menores e para notificações de direitos autorais.
