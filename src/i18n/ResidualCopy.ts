import type { SupportedLocale } from "./I18nManager";

/**
 * Translations of interface messages still written directly in the code (thrown errors, status
 * lines), which reach the screen without a translation key: [pt-PT, en-US, es] for each pt-BR
 * source. It is a static, reviewed lookup of whole messages: nothing else is rewritten, and pt-BR
 * is never touched. The DOM bridge below skips readers, so the text of a book or comic stays as it
 * is; readers translate their own error messages through I18nManager.message().
 */
type Row = readonly [ptPt: string, en: string, es: string];
const COPY: Readonly<Record<string, Row>> = {
  // Library and account
  "Esta conta não possui uma licença ativa.": ["Esta conta não tem uma licença ativa.", "This account does not have an active license.", "Esta cuenta no tiene una licencia activa."],
  "Não foi possível validar este aparelho.": ["Não foi possível validar este dispositivo.", "This device could not be validated.", "No se pudo validar este dispositivo."],
  "Este aparelho foi revogado. Entre novamente em um aparelho autorizado.": ["Este dispositivo foi revogado. Inicie sessão novamente num dispositivo autorizado.", "This device was revoked. Sign in again on an authorized device.", "Este dispositivo fue revocado. Inicia sesión de nuevo en un dispositivo autorizado."],
  "Livro adicionado à biblioteca.": ["Livro adicionado à biblioteca.", "Book added to the library.", "Libro añadido a la biblioteca."],
  "Selecione o mesmo formato do livro.": ["Selecione o mesmo formato do livro.", "Select the same format as the book.", "Selecciona el mismo formato del libro."],
  "Livro atualizado.": ["Livro atualizado.", "Book updated.", "Libro actualizado."],
  "Livro e arquivo removidos.": ["Livro e ficheiro removidos.", "Book and file removed.", "Libro y archivo eliminados."],
  "Arquivo local restaurado.": ["Ficheiro local restaurado.", "Local file restored.", "Archivo local restaurado."],
  "Não foi possível localizar o arquivo.": ["Não foi possível localizar o ficheiro.", "The file could not be found.", "No se pudo localizar el archivo."],
  "Outras HQs": ["Outras BD", "Other comics", "Otros cómics"],
  "HQ adicionada à biblioteca.": ["BD adicionada à biblioteca.", "Comic added to the library.", "Cómic añadido a la biblioteca."],
  "Este livro já está sendo baixado.": ["Este livro já está a ser transferido.", "This book is already downloading.", "Este libro ya se está descargando."],
  "Não foi possível baixar o livro. Tentar novamente.": ["Não foi possível transferir o livro. Tentar novamente.", "The book could not be downloaded. Try again.", "No se pudo descargar el libro. Intentar de nuevo."],
  "Não foi possível adicionar este livro.": ["Não foi possível adicionar este livro.", "This book could not be added.", "No se pudo añadir este libro."],
  "Sua sessão expirou.": ["A sua sessão expirou.", "Your session has expired.", "Tu sesión ha caducado."],
  "Autenticação necessária.": ["Autenticação necessária.", "Authentication required.", "Autenticación necesaria."],
  "O Firebase não devolveu a conta.": ["O Firebase não devolveu a conta.", "Firebase did not return the account.", "Firebase no devolvió la cuenta."],
  "Não foi possível entrar com o Google.": ["Não foi possível iniciar sessão com o Google.", "Could not sign in with Google.", "No se pudo iniciar sesión con Google."],
  "Espaço insuficiente para salvar este livro no dispositivo.": ["Espaço insuficiente para guardar este livro no dispositivo.", "Not enough space to save this book on the device.", "No hay espacio suficiente para guardar este libro en el dispositivo."],
  "Sem acesso a esta pasta no Google Drive.": ["Sem acesso a esta pasta no Google Drive.", "No access to this folder on Google Drive.", "Sin acceso a esta carpeta en Google Drive."],
  "Este livro já está na sua biblioteca.": ["Este livro já está na sua biblioteca.", "This book is already in your library.", "Este libro ya está en tu biblioteca."],
  "Já existe outra versão deste livro na biblioteca.": ["Já existe outra versão deste livro na biblioteca.", "Another version of this book is already in the library.", "Ya hay otra versión de este libro en la biblioteca."],
  "Não foi possível abrir o armazenamento local.": ["Não foi possível abrir o armazenamento local.", "Local storage could not be opened.", "No se pudo abrir el almacenamiento local."],
  "Feche outras abas do Lumeo para atualizar o armazenamento.": ["Feche outros separadores do Lumeo para atualizar o armazenamento.", "Close other Lumeo tabs to update storage.", "Cierra otras pestañas de Lumeo para actualizar el almacenamiento."],
  "Falha no armazenamento local.": ["Falha no armazenamento local.", "Local storage failed.", "Error en el almacenamiento local."],
  // Importing
  "Seleção do Google Drive cancelada.": ["Seleção do Google Drive cancelada.", "Google Drive selection canceled.", "Selección de Google Drive cancelada."],
  "Não foi possível abrir o Google Drive. Tente novamente.": ["Não foi possível abrir o Google Drive. Tente novamente.", "Google Drive could not be opened. Try again.", "No se pudo abrir Google Drive. Inténtalo de nuevo."],
  "Não foi possível carregar o seletor do Google Drive.": ["Não foi possível carregar o seletor do Google Drive.", "The Google Drive picker could not be loaded.", "No se pudo cargar el selector de Google Drive."],
  "Não foi possível carregar o acesso ao Google Drive.": ["Não foi possível carregar o acesso ao Google Drive.", "Google Drive access could not be loaded.", "No se pudo cargar el acceso a Google Drive."],
  "O download demorou demais. Tente novamente.": ["A transferência demorou demasiado. Tente novamente.", "The download took too long. Try again.", "La descarga tardó demasiado. Inténtalo de nuevo."],
  "O arquivo não existe mais ou não está acessível.": ["O ficheiro já não existe ou não está acessível.", "The file no longer exists or is not accessible.", "El archivo ya no existe o no está accesible."],
  "O Google Drive negou acesso ao arquivo.": ["O Google Drive negou o acesso ao ficheiro.", "Google Drive denied access to the file.", "Google Drive denegó el acceso al archivo."],
  "Falha ao baixar o livro do Google Drive.": ["Falha ao transferir o livro do Google Drive.", "Could not download the book from Google Drive.", "Error al descargar el libro de Google Drive."],
  "Formato não suportado. Escolha PDF, EPUB, CBR ou CBZ.": ["Formato não suportado. Escolha PDF, EPUB, CBR ou CBZ.", "Unsupported format. Choose PDF, EPUB, CBR or CBZ.", "Formato no compatible. Elige PDF, EPUB, CBR o CBZ."],
  "O arquivo selecionado está vazio.": ["O ficheiro selecionado está vazio.", "The selected file is empty.", "El archivo seleccionado está vacío."],
  "Este link aponta para uma pasta. Escolha um arquivo dentro dela.": ["Este link aponta para uma pasta. Escolha um ficheiro dentro dela.", "This link points to a folder. Choose a file inside it.", "Este enlace apunta a una carpeta. Elige un archivo dentro de ella."],
  "Informe um link válido para um arquivo PDF ou EPUB.": ["Indique um link válido para um ficheiro PDF ou EPUB.", "Enter a valid link to a PDF or EPUB file.", "Indica un enlace válido a un archivo PDF o EPUB."],
  "Use um link HTTPS válido.": ["Use um link HTTPS válido.", "Use a valid HTTPS link.", "Usa un enlace HTTPS válido."],
  "Este arquivo exige autorização. Use o Google Drive para entrar.": ["Este ficheiro exige autorização. Use o Google Drive para iniciar sessão.", "This file requires authorization. Use Google Drive to sign in.", "Este archivo requiere autorización. Usa Google Drive para iniciar sesión."],
  "Não foi possível baixar o arquivo pelo link.": ["Não foi possível transferir o ficheiro através do link.", "The file could not be downloaded from the link.", "No se pudo descargar el archivo desde el enlace."],
  "Importação cancelada.": ["Importação cancelada.", "Import canceled.", "Importación cancelada."],
  "Conversão cancelada.": ["Conversão cancelada.", "Conversion canceled.", "Conversión cancelada."],
  "Escolha um arquivo .lima.": ["Escolha um ficheiro .lima.", "Choose a .lima file.", "Elige un archivo .lima."],
  "Este arquivo é baseado em imagens. A conversão adaptável pode ter qualidade reduzida.": ["Este ficheiro é baseado em imagens. A conversão adaptável pode ter qualidade reduzida.", "This file is image-based. The adaptive conversion may have reduced quality.", "Este archivo se basa en imágenes. La conversión adaptable puede tener menos calidad."],
  "O arquivo selecionado não corresponde ao livro do catálogo.": ["O ficheiro selecionado não corresponde ao livro do catálogo.", "The selected file does not match the catalog book.", "El archivo seleccionado no corresponde al libro del catálogo."],
  "O arquivo selecionado não corresponde a esta HQ.": ["O ficheiro selecionado não corresponde a esta BD.", "The selected file does not match this comic.", "El archivo seleccionado no corresponde a este cómic."],
  "Este formato ainda não pode ser adicionado à biblioteca.": ["Este formato ainda não pode ser adicionado à biblioteca.", "This format cannot be added to the library yet.", "Este formato aún no se puede añadir a la biblioteca."],
  "Não foi possível processar a capa.": ["Não foi possível processar a capa.", "The cover could not be processed.", "No se pudo procesar la portada."],
  "EPUB sem capa declarada.": ["EPUB sem capa declarada.", "EPUB with no declared cover.", "EPUB sin portada declarada."],
  "Não foi possível salvar a capa.": ["Não foi possível guardar a capa.", "The cover could not be saved.", "No se pudo guardar la portada."],
  "Falha ao criar capa.": ["Falha ao criar a capa.", "Could not create the cover.", "Error al crear la portada."],
  "A API do catálogo respondeu uma página HTML em vez dos dados. Verifique a conexão e tente novamente.": ["A API do catálogo respondeu com uma página HTML em vez dos dados. Verifique a ligação e tente novamente.", "The catalog API returned an HTML page instead of data. Check your connection and try again.", "La API del catálogo devolvió una página HTML en lugar de los datos. Comprueba la conexión e inténtalo de nuevo."],
  "A API do catálogo retornou uma resposta não JSON. Tente novamente.": ["A API do catálogo devolveu uma resposta não JSON. Tente novamente.", "The catalog API returned a non-JSON response. Try again.", "La API del catálogo devolvió una respuesta que no es JSON. Inténtalo de nuevo."],
  "A API do catálogo retornou uma resposta inválida. Tente novamente.": ["A API do catálogo devolveu uma resposta inválida. Tente novamente.", "The catalog API returned an invalid response. Try again.", "La API del catálogo devolvió una respuesta no válida. Inténtalo de nuevo."],
  // Readers
  "Livro não encontrado na biblioteca local.": ["Livro não encontrado na biblioteca local.", "Book not found in the local library.", "Libro no encontrado en la biblioteca local."],
  "Leitor EPUB será implementado na próxima etapa.": ["O leitor EPUB será implementado na próxima etapa.", "The EPUB reader will be added in a later step.", "El lector EPUB se añadirá en una próxima etapa."],
  "O arquivo PDF não está mais disponível neste dispositivo.": ["O ficheiro PDF já não está disponível neste dispositivo.", "The PDF file is no longer available on this device.", "El archivo PDF ya no está disponible en este dispositivo."],
  "O arquivo não está mais disponível neste dispositivo.": ["O ficheiro já não está disponível neste dispositivo.", "The file is no longer available on this device.", "El archivo ya no está disponible en este dispositivo."],
  "HQ excede o limite de tamanho.": ["A BD excede o limite de tamanho.", "The comic exceeds the size limit.", "El cómic supera el límite de tamaño."],
  "Falha ao converter HQ.": ["Falha ao converter a BD.", "Could not convert the comic.", "Error al convertir el cómic."],
  "Pagina de HQ inconsistente.": ["Página de BD inconsistente.", "Inconsistent comic page.", "Página de cómic incoherente."],
  "Conversor exclusivo de HQ/manga.": ["Conversor exclusivo de BD/manga.", "Converter for comics and manga only.", "Conversor exclusivo para cómics y manga."],
  "Canvas indisponivel para leitura de pagina de HQ.": ["Canvas indisponível para a leitura da página da BD.", "Canvas unavailable for reading the comic page.", "Canvas no disponible para leer la página del cómic."],
  "Canvas indisponivel para conversao de HQ.": ["Canvas indisponível para a conversão da BD.", "Canvas unavailable for converting the comic.", "Canvas no disponible para convertir el cómic."],
  "Falha ao codificar pagina.": ["Falha ao codificar a página.", "Could not encode the page.", "Error al codificar la página."],
  "Pagina nao renderizada.": ["Página não processada.", "Page not rendered.", "Página no procesada."],
  "Interacao associada a pagina incorreta.": ["Interação associada à página incorreta.", "Interaction linked to the wrong page.", "Interacción asociada a la página incorrecta."],
  // Comic and LIMA integrity checks
  "Formato LIMA inválido.": ["Formato LIMA inválido.", "Invalid LIMA format.", "Formato LIMA no válido."],
  "Versão LIMA não suportada.": ["Versão LIMA não suportada.", "Unsupported LIMA version.", "Versión LIMA no compatible."],
  "Identidade do documento inconsistente.": ["Identidade do documento inconsistente.", "Inconsistent document identity.", "Identidad del documento incoherente."],
  "Blocos LIMA possuem identificadores inválidos.": ["Os blocos LIMA têm identificadores inválidos.", "LIMA blocks have invalid identifiers.", "Los bloques LIMA tienen identificadores no válidos."],
  "Bloco referencia capítulo inexistente.": ["O bloco refere um capítulo inexistente.", "A block refers to a chapter that does not exist.", "Un bloque hace referencia a un capítulo inexistente."],
  "Capítulo possui limites inválidos.": ["O capítulo tem limites inválidos.", "A chapter has invalid limits.", "Un capítulo tiene límites no válidos."],
  "Manifest e documento da HQ possuem quantidades de páginas diferentes.": ["O manifesto e o documento da BD têm números de páginas diferentes.", "The comic's manifest and document have different page counts.", "El manifiesto y el documento del cómic tienen distinto número de páginas."],
  "Manifest e metadados da HQ apontam para documentos diferentes.": ["O manifesto e os metadados da BD apontam para documentos diferentes.", "The comic's manifest and metadata point to different documents.", "El manifiesto y los metadatos del cómic apuntan a documentos distintos."],
  "Manifest e pagina da HQ inconsistentes.": ["Manifesto e página da BD inconsistentes.", "The comic's manifest and page are inconsistent.", "Manifiesto y página del cómic incoherentes."],
  "Página de HQ com identificador duplicado.": ["Página de BD com identificador duplicado.", "Comic page with a duplicate identifier.", "Página de cómic con identificador duplicado."],
  "Formato LIMA inválido para HQ.": ["Formato LIMA inválido para BD.", "Invalid LIMA format for a comic.", "Formato LIMA no válido para cómic."],
  "Versão LIMA de HQ não suportada.": ["Versão LIMA de BD não suportada.", "Unsupported comic LIMA version.", "Versión LIMA de cómic no compatible."],
  "Manifest LIMA não é de HQ.": ["O manifesto LIMA não é de BD.", "The LIMA manifest is not for a comic.", "El manifiesto LIMA no es de un cómic."],
  "Manifest LIMA de HQ sem metadata padrão.": ["Manifesto LIMA de BD sem metadados predefinidos.", "Comic LIMA manifest without standard metadata.", "Manifiesto LIMA de cómic sin metadatos estándar."],
  "Estrutura LIMA de HQ inválida.": ["Estrutura LIMA de BD inválida.", "Invalid comic LIMA structure.", "Estructura LIMA de cómic no válida."],
  "Imagem de HQ fora de pages/.": ["Imagem de BD fora de pages/.", "Comic image outside pages/.", "Imagen de cómic fuera de pages/."],
  "Interação de HQ fora de interaction/.": ["Interação de BD fora de interaction/.", "Comic interaction outside interaction/.", "Interacción de cómic fuera de interaction/."],
  "Índice de página de HQ inválido.": ["Índice de página de BD inválido.", "Invalid comic page index.", "Índice de página de cómic no válido."],
  "Regiao duplicada na pagina de HQ.": ["Região duplicada na página da BD.", "Duplicate region on the comic page.", "Región duplicada en la página del cómic."],
  "Hierarquia visual de HQ inválida.": ["Hierarquia visual de BD inválida.", "Invalid comic visual hierarchy.", "Jerarquía visual de cómic no válida."],
  "Cena de HQ duplicada.": ["Cena de BD duplicada.", "Duplicate comic scene.", "Escena de cómic duplicada."],
  "Tipo de cena de HQ inválido.": ["Tipo de cena de BD inválido.", "Invalid comic scene type.", "Tipo de escena de cómic no válido."],
  "Hierarquia de HQ sem cena raiz.": ["Hierarquia de BD sem cena raiz.", "Comic hierarchy without a root scene.", "Jerarquía de cómic sin escena raíz."],
  "Filho de cena de HQ inválido.": ["Filho de cena de BD inválido.", "Invalid comic scene child.", "Hijo de escena de cómic no válido."],
  "Associação visual de HQ inválida.": ["Associação visual de BD inválida.", "Invalid comic visual association.", "Asociación visual de cómic no válida."],
  "Interseção de cena de HQ inválida.": ["Interseção de cena de BD inválida.", "Invalid comic scene intersection.", "Intersección de escena de cómic no válida."],
  "Elemento visual de HQ inválido.": ["Elemento visual de BD inválido.", "Invalid comic visual element.", "Elemento visual de cómic no válido."],
  "Elemento visual sem cena válida.": ["Elemento visual sem cena válida.", "Visual element without a valid scene.", "Elemento visual sin escena válida."],
  "Interseção de elemento visual inválida.": ["Interseção de elemento visual inválida.", "Invalid visual element intersection.", "Intersección de elemento visual no válida."],
  "Elemento interativo sem região de HQ.": ["Elemento interativo sem região de BD.", "Interactive element without a comic region.", "Elemento interactivo sin región de cómic."],
  "Asset de HQ fora de interaction/assets/.": ["Recurso de BD fora de interaction/assets/.", "Comic asset outside interaction/assets/.", "Recurso de cómic fuera de interaction/assets/."],
  "Região de texto de HQ sem identificador.": ["Região de texto de BD sem identificador.", "Comic text region without an identifier.", "Región de texto de cómic sin identificador."],
  "Região de texto de HQ em página inconsistente.": ["Região de texto de BD em página inconsistente.", "Comic text region on an inconsistent page.", "Región de texto de cómic en una página incoherente."],
  "Confiança OCR da HQ deve ser normalizada entre 0 e 1.": ["A confiança OCR da BD deve estar normalizada entre 0 e 1.", "The comic's OCR confidence must be normalized between 0 and 1.", "La confianza OCR del cómic debe estar normalizada entre 0 y 1."],
  "Coordenada de HQ deve ser finita.": ["A coordenada da BD deve ser finita.", "A comic coordinate must be finite.", "La coordenada del cómic debe ser finita."],
  "Coordenada de HQ deve ser normalizada e positiva.": ["A coordenada da BD deve estar normalizada e ser positiva.", "A comic coordinate must be normalized and positive.", "La coordenada del cómic debe estar normalizada y ser positiva."],
  "Região de HQ ultrapassa os limites normalizados da página.": ["A região da BD ultrapassa os limites normalizados da página.", "The comic region goes beyond the page's normalized limits.", "La región del cómic supera los límites normalizados de la página."],
  "Container LIMA de HQ contém caminho inseguro.": ["O contentor LIMA da BD contém um caminho inseguro.", "The comic's LIMA container has an unsafe path.", "El contenedor LIMA del cómic contiene una ruta insegura."],
  // Downloads on the device
  "Download nativo indisponível neste dispositivo.": ["Transferência nativa indisponível neste dispositivo.", "Native download is unavailable on this device.", "Descarga nativa no disponible en este dispositivo."],
  "O componente de download do Android não está disponível.": ["O componente de transferência do Android não está disponível.", "The Android download component is not available.", "El componente de descarga de Android no está disponible."],
  "O arquivo salvo não pôde ser preparado para a biblioteca.": ["O ficheiro guardado não pôde ser preparado para a biblioteca.", "The saved file could not be prepared for the library.", "El archivo guardado no se pudo preparar para la biblioteca."],
  "O arquivo salvo está incompleto.": ["O ficheiro guardado está incompleto.", "The saved file is incomplete.", "El archivo guardado está incompleto."],
  "Não foi possível baixar o livro.": ["Não foi possível transferir o livro.", "The book could not be downloaded.", "No se pudo descargar el libro."],
  "A origem do livro precisa usar HTTPS.": ["A origem do livro tem de usar HTTPS.", "The book's source must use HTTPS.", "El origen del libro debe usar HTTPS."],
  "A origem redirecionou a requisição muitas vezes.": ["A origem redirecionou o pedido demasiadas vezes.", "The source redirected the request too many times.", "El origen redirigió la solicitud demasiadas veces."],
  "A origem retornou uma página em vez do livro.": ["A origem devolveu uma página em vez do livro.", "The source returned a page instead of the book.", "El origen devolvió una página en lugar del libro."],
  "A origem não retornou conteúdo.": ["A origem não devolveu conteúdo.", "The source returned no content.", "El origen no devolvió contenido."],
  "Download cancelado.": ["Transferência cancelada.", "Download canceled.", "Descarga cancelada."],
  "O arquivo baixado está vazio.": ["O ficheiro transferido está vazio.", "The downloaded file is empty.", "El archivo descargado está vacío."],
  "O tamanho do arquivo não confere.": ["O tamanho do ficheiro não corresponde.", "The file size does not match.", "El tamaño del archivo no coincide."],
  "A integridade do arquivo não confere.": ["A integridade do ficheiro não corresponde.", "The file's integrity check failed.", "La integridad del archivo no coincide."],
  "Não foi possível finalizar o arquivo.": ["Não foi possível concluir o ficheiro.", "The file could not be finished.", "No se pudo finalizar el archivo."],
  "Não foi possível salvar o livro neste dispositivo.": ["Não foi possível guardar o livro neste dispositivo.", "The book could not be saved on this device.", "No se pudo guardar el libro en este dispositivo."],
  "Não foi possível validar o arquivo.": ["Não foi possível validar o ficheiro.", "The file could not be validated.", "No se pudo validar el archivo."],
  "O arquivo baixado não corresponde ao formato esperado.": ["O ficheiro transferido não corresponde ao formato esperado.", "The downloaded file does not match the expected format.", "El archivo descargado no corresponde al formato esperado."],
  "Dados do livro inválidos.": ["Dados do livro inválidos.", "Invalid book data.", "Datos del libro no válidos."],
  "Não foi possível preparar o armazenamento local.": ["Não foi possível preparar o armazenamento local.", "Local storage could not be prepared.", "No se pudo preparar el almacenamiento local."],
  "A URL do livro é inválida.": ["O URL do livro é inválido.", "The book's URL is invalid.", "La URL del libro no es válida."],
  "Identificador do livro ausente.": ["Identificador do livro em falta.", "Book identifier is missing.", "Falta el identificador del libro."],
  // Sign-in and native plugins
  "Firebase não está configurado neste app.": ["O Firebase não está configurado nesta aplicação.", "Firebase is not configured in this app.", "Firebase no está configurado en esta aplicación."],
  "O google-services.json não tem o cliente Web do login com Google.": ["O google-services.json não tem o cliente Web do início de sessão com o Google.", "google-services.json does not have the Web client for Google sign-in.", "google-services.json no tiene el cliente web para iniciar sesión con Google."],
  "O Google não concluiu a entrada. Tente novamente; se o problema continuar, verifique a configuração do login.": ["O Google não concluiu o início de sessão. Tente novamente; se o problema persistir, verifique a configuração do início de sessão.", "Google did not finish signing in. Try again; if it keeps happening, check the sign-in setup.", "Google no completó el inicio de sesión. Inténtalo de nuevo; si continúa, revisa la configuración del inicio de sesión."],
  "Nenhuma conta Google neste celular.": ["Nenhuma conta Google neste telemóvel.", "No Google account on this phone.", "No hay ninguna cuenta de Google en este teléfono."],
  "O Google não devolveu uma conta.": ["O Google não devolveu uma conta.", "Google did not return an account.", "Google no devolvió una cuenta."],
  "O Firebase recusou o login. Confira o login com Google no Firebase.": ["O Firebase recusou o início de sessão. Verifique o início de sessão com o Google no Firebase.", "Firebase refused the sign-in. Check Google sign-in in Firebase.", "Firebase rechazó el inicio de sesión. Revisa el inicio de sesión con Google en Firebase."],
  "Não foi possível verificar a assinatura do aplicativo.": ["Não foi possível verificar a assinatura da aplicação.", "The app's signature could not be verified.", "No se pudo verificar la firma de la aplicación."],
  "Nenhum capítulo para tocar.": ["Nenhum capítulo para reproduzir.", "No chapter to play.", "Ningún capítulo para reproducir."],
  "Fila de capítulos inválida.": ["Fila de capítulos inválida.", "Invalid chapter queue.", "Cola de capítulos no válida."],
  "Página ou regiões de texto ausentes.": ["Página ou regiões de texto em falta.", "Page or text regions are missing.", "Faltan la página o las regiones de texto."],
  "Página ausente.": ["Página em falta.", "Page is missing.", "Falta la página."],
  "A segmentação local da página falhou.": ["A segmentação local da página falhou.", "Local page segmentation failed.", "La segmentación local de la página falló."],
  // Study tools
  "Trecho não encontrado.": ["Excerto não encontrado.", "Passage not found.", "Fragmento no encontrado."],
  "Definição direta disponível em inglês. Você pode pesquisar este termo na web.": ["Definição direta disponível em inglês. Pode pesquisar este termo na Web.", "Direct definitions are available in English. You can search for this term on the web.", "Definición directa disponible en inglés. Puedes buscar este término en la web."],
  "Não encontramos uma definição para este termo.": ["Não encontrámos uma definição para este termo.", "We could not find a definition for this term.", "No encontramos una definición para este término."],
  "A fonte não retornou uma definição.": ["A fonte não devolveu uma definição.", "The source did not return a definition.", "La fuente no devolvió una definición."],
  "A consulta demorou demais. Tente novamente.": ["A consulta demorou demasiado. Tente novamente.", "The lookup took too long. Try again.", "La consulta tardó demasiado. Inténtalo de nuevo."],
  "O serviço está indisponível. Tente novamente.": ["O serviço está indisponível. Tente novamente.", "The service is unavailable. Try again.", "El servicio no está disponible. Inténtalo de nuevo."],
  "Origem não encontrada.": ["Origem não encontrada.", "Origin not found.", "Origen no encontrado."],
  "Este recurso precisa de conexão.": ["Este recurso precisa de ligação à Internet.", "This feature needs a connection.", "Esta función necesita conexión."],
  "Selecione apenas uma palavra para esta consulta.": ["Selecione apenas uma palavra para esta consulta.", "Select only one word for this lookup.", "Selecciona solo una palabra para esta consulta."],
  "A tradução está indisponível.": ["A tradução está indisponível.", "Translation is unavailable.", "La traducción no está disponible."],
  "O serviço não retornou uma tradução.": ["O serviço não devolveu uma tradução.", "The service did not return a translation.", "El servicio no devolvió una traducción."],
  // Billing, as the native plugin words it
  "Google Play Billing indisponível.": ["Google Play Billing indisponível.", "Google Play Billing is unavailable.", "Google Play Billing no está disponible."],
  "Produtos indisponíveis.": ["Produtos indisponíveis.", "Products are unavailable.", "Productos no disponibles."],
  "Entre na sua conta para assinar.": ["Inicie sessão na sua conta para subscrever.", "Sign in to your account to subscribe.", "Inicia sesión en tu cuenta para suscribirte."],
  "Produto não carregado.": ["Produto não carregado.", "Product not loaded.", "Producto no cargado."],
  "Oferta não disponível para novas compras.": ["Oferta não disponível para novas compras.", "This offer is not available for new purchases.", "Oferta no disponible para nuevas compras."],
  "Já existe uma compra em andamento.": ["Já existe uma compra em curso.", "A purchase is already in progress.", "Ya hay una compra en curso."],
  "Não foi possível confirmar a compra agora.": ["Não foi possível confirmar a compra agora.", "The purchase could not be confirmed right now.", "No se pudo confirmar la compra ahora."],
};

const PATTERNS: ReadonlyArray<readonly [RegExp, Row]> = [
  [/^O conteúdo do arquivo não corresponde ao formato (.+)\.$/, ["O conteúdo do ficheiro não corresponde ao formato $1.", "The file's content does not match the $1 format.", "El contenido del archivo no corresponde al formato $1."]],
  [/^Arquivo (.+) ausente no pacote LIMA\.$/, ["Ficheiro $1 em falta no pacote LIMA.", "File $1 is missing from the LIMA package.", "Falta el archivo $1 en el paquete LIMA."]],
  [/^Arquivo (.+) ausente no pacote LIMA de HQ\.$/, ["Ficheiro $1 em falta no pacote LIMA da BD.", "File $1 is missing from the comic's LIMA package.", "Falta el archivo $1 en el paquete LIMA del cómic."]],
  [/^Escolha uma página entre 1 e (\d+)\.$/, ["Escolha uma página entre 1 e $1.", "Choose a page between 1 and $1.", "Elige una página entre 1 y $1."]],
];

const COLUMN: Readonly<Record<SupportedLocale, number>> = { "pt-BR": -1, "pt-PT": 0, "en-US": 1, es: 2 };

/** The message in this language; anything not in this list comes back exactly as it was. */
export function residualCopy(value: string, locale: SupportedLocale): string {
  const column = COLUMN[locale]; if (column < 0) return value;
  const known = Object.prototype.hasOwnProperty.call(COPY, value) ? COPY[value] : undefined;
  if (known) return known[column]!;
  for (const [pattern, row] of PATTERNS) if (pattern.test(value)) return value.replace(pattern, row[column]!);
  return value;
}

/** The reviewed messages (tests check that each still exists in the code). */
export const RESIDUAL_SOURCES: readonly string[] = Object.keys(COPY);
export const RESIDUAL_ROWS: readonly Row[] = Object.values(COPY);

const ATTRIBUTES = ["aria-label", "aria-description", "placeholder", "title"] as const;
const inReader = (element: Element | null): boolean => Boolean(element?.closest("[data-reader-theme]"));

function localizeText(text: Text, locale: SupportedLocale): void {
  if (inReader(text.parentElement)) return;
  const source = text.data, trimmed = source.trim(); if (!trimmed) return;
  const translated = residualCopy(trimmed, locale);
  if (translated !== trimmed) text.data = source.replace(trimmed, () => translated);
}

function localizeAttributes(element: Element, locale: SupportedLocale): void {
  if (inReader(element)) return;
  for (const attribute of ATTRIBUTES) {
    const value = element.getAttribute(attribute); if (!value) continue;
    const translated = residualCopy(value, locale); if (translated !== value) element.setAttribute(attribute, translated);
  }
}

export function localizeResidualTree(root: Element, locale: SupportedLocale): void {
  if (locale === "pt-BR" || inReader(root)) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = []; let node: Node | null;
  while ((node = walker.nextNode())) texts.push(node as Text);
  texts.forEach(text => localizeText(text, locale));
  localizeAttributes(root, locale);
  root.querySelectorAll(ATTRIBUTES.map(name => `[${name}]`).join(",")).forEach(element => localizeAttributes(element, locale));
}

let observer: MutationObserver | null = null;
let observedLocale: SupportedLocale = "pt-BR";

/** Messages appear after a screen is drawn (a failed download, say), so this keeps watching. */
export function observeResidualCopy(locale: SupportedLocale): void {
  if (typeof MutationObserver === "undefined" || typeof document === "undefined") return;
  observedLocale = locale;
  if (locale === "pt-BR") { observer?.disconnect(); observer = null; return; }
  if (observer) return;
  observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === "characterData") localizeText(record.target as Text, observedLocale);
      else if (record.type === "attributes") localizeAttributes(record.target as Element, observedLocale);
      else record.addedNodes.forEach(added => {
        if (added.nodeType === Node.TEXT_NODE) localizeText(added as Text, observedLocale);
        else if (added.nodeType === Node.ELEMENT_NODE) localizeResidualTree(added as Element, observedLocale);
      });
    }
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRIBUTES] });
}
