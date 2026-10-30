import type { SupportedLocale } from "./I18nManager";

export interface PrivacySection { heading: string; paragraphs: readonly string[] }
export interface PrivacyPolicy { title: string; updated: string; intro: string; sections: readonly PrivacySection[] }

/**
 * The privacy policy shown in the app. Each statement describes what the code does: if the app starts
 * collecting or sending something new, or a provider changes, this text changes with it. The points
 * still to be confirmed outside the code are listed in docs/GOOGLE_PLAY.md.
 */
export const PRIVACY_POLICY: Readonly<Record<SupportedLocale, PrivacyPolicy>> = {
  "pt-BR": {
    title: "Política de Privacidade", updated: "Última atualização: outubro de 2026.",
    intro: "O Lumeo Android é uma biblioteca pessoal: seus livros, HQs, audiolivros e preferências ficam no dispositivo. Esta política explica o que sai do dispositivo, para quem e por quê: a conta, o Google Drive, as compras do Premium, os anúncios do plano gratuito e as consultas que você pede no leitor.",
    sections: [
      { heading: "1. Conta e entrada", paragraphs: [
        "Para usar o Lumeo no Android é preciso entrar com uma conta Google, pelo Firebase Authentication (serviço do Google). Nesse processo são tratados o identificador da conta, o e-mail, o nome e a foto do perfil. O nome e a foto aparecem no menu do aplicativo.",
      ] },
      { heading: "2. Biblioteca e arquivos locais", paragraphs: [
        "Você escolhe arquivos PDF, EPUB, CBR e CBZ pelo seletor de arquivos do Android, que dá ao aplicativo acesso somente aos itens escolhidos. O Lumeo não pede acesso contínuo a todos os arquivos do aparelho.",
        "Os livros, capas, organização por gênero, progresso, preferências, marcadores, destaques, anotações e lembretes de leitura ficam no armazenamento privado do aplicativo. O reconhecimento de texto e de balões das HQs é feito no próprio dispositivo.",
      ] },
      { heading: "3. Google Drive", paragraphs: [
        "Quando você cola um link de uma pasta do Google Drive, o Lumeo acessa o Drive diretamente pela API oficial do Google. Links públicos podem ser lidos com a chave pública do aplicativo; pastas privadas pedem sua autorização pelo fluxo oficial do Google, que pode ser recusada ou cancelada.",
        "O aplicativo pede somente o escopo drive.readonly, usado para listar pastas, ler metadados e baixar os arquivos e capítulos que você escolher. O Lumeo não cria, altera, move ou exclui conteúdo no seu Google Drive. O token de acesso fica apenas em memória durante a sessão e não é enviado a servidores do Lumeo.",
        "Os arquivos baixados e as capas ficam no armazenamento privado do aplicativo para leitura offline. O Lumeo não envia seus livros, HQs, capas ou o conteúdo das suas leituras a servidores próprios.",
      ] },
      { heading: "4. Lumeo Premium e Google Play", paragraphs: [
        "A assinatura é vendida e cobrada pelo Google Play, de acordo com os termos dele. O Lumeo não recebe os dados do seu cartão ou de outro meio de pagamento. O preço e a moeda são os informados pelo Google Play para a sua conta.",
        "Para confirmar uma compra, o aplicativo envia o token da compra e o produto às nossas funções no Firebase (Cloud Functions), que consultam o Google Play. No Cloud Firestore ficam o token vinculado ao identificador da sua conta, o produto, o estado e a data de validade. Ao Google Play enviamos um código derivado da sua conta, que não revela quem você é, para ligar a compra à conta certa.",
        "O cancelamento é feito no Google Play: o Premium continua até o fim do período pago. Quando a assinatura expira, é reembolsada ou revogada, a conta volta ao plano gratuito. O dispositivo guarda a última resposta do servidor para funcionar sem conexão.",
      ] },
      { heading: "5. Compras anteriores pela Hotmart", paragraphs: [
        "Quem comprou o Lumeo pela Hotmart mantém o acesso. A Hotmart nos avisa da compra, e guardamos no Cloud Firestore somente um código irreversível (hash) do e-mail do comprador, o produto, o pedido e o estado da compra. Esse código é comparado com o e-mail verificado da conta que entra no aplicativo. O tratamento feito pela própria Hotmart segue a política dela.",
      ] },
      { heading: "6. Anúncios no plano gratuito", paragraphs: [
        "Quando os anúncios estão ativados no aplicativo, o plano gratuito mostra banners do Google AdMob em Início, Biblioteca e Explorar. Eles nunca aparecem nos leitores, nos audiolivros ou nas configurações, e contas Premium não veem anúncios.",
        "O Google pode tratar o identificador de publicidade do Android, o endereço IP, dados do dispositivo e a interação com os anúncios, conforme as políticas dele. Nas regiões em que a lei exige, um formulário de consentimento do Google aparece antes dos anúncios, e você pode revê-lo em Lumeo Premium, na opção Privacidade e anúncios, quando disponível. O identificador de publicidade pode ser redefinido ou excluído nas configurações do Android.",
      ] },
      { heading: "7. Consultas no leitor", paragraphs: [
        "Somente quando você pede: a tradução envia o trecho selecionado ao serviço MyMemory; o significado envia a palavra ao Free Dictionary API (dictionaryapi.dev); e a pesquisa abre o texto selecionado no Google. Esses serviços seguem as próprias políticas. Não use essas opções em trechos que não queira compartilhar.",
      ] },
      { heading: "8. Diagnóstico", paragraphs: [
        "O Lumeo não adiciona ferramentas próprias de análise de uso ou de relatórios de falhas. O diagnóstico das configurações só é copiado quando você toca no botão, e só sai do aparelho se você decidir enviá-lo.",
      ] },
      { heading: "9. Uso limitado dos dados Google", paragraphs: [
        "O acesso aos dados do Google Drive segue a Google API Services User Data Policy, incluindo os requisitos de Limited Use. As informações recebidas do Drive são usadas somente para fornecer a importação e a reprodução que você pediu, e não são vendidas nem usadas para publicidade.",
      ] },
      { heading: "10. Compartilhamento", paragraphs: [
        "O Lumeo não vende dados pessoais. Os dados descritos aqui são tratados pelos serviços necessários ao funcionamento: Google (Firebase, Google Drive, Google Play e AdMob), Hotmart e, quando você pede uma consulta, MyMemory e Free Dictionary API. Esses serviços podem tratar dados fora do seu país.",
      ] },
      { heading: "11. Conservação e segurança", paragraphs: [
        "Os dados locais ficam no dispositivo até você removê-los ou desinstalar o aplicativo. Os dados da conta e das compras ficam no servidor enquanto forem necessários para confirmar o Premium e cumprir obrigações legais, ou até um pedido de exclusão.",
        "A comunicação usa conexões seguras. No servidor, cada conta só pode ler o próprio estado do Premium, e o aplicativo não pode alterá-lo. Nenhum sistema, contudo, pode garantir segurança absoluta.",
      ] },
      { heading: "12. Seus direitos", paragraphs: [
        "Conforme a lei aplicável, como a LGPD no Brasil e o RGPD na União Europeia, você pode pedir acesso, correção ou exclusão dos seus dados, opor-se a um tratamento e retirar um consentimento. A exclusão da conta e dos dados no servidor é feita a pedido, pelo canal de contato abaixo.",
        "Você também pode revogar o acesso do Lumeo ao Google Drive na sua Conta Google, sair da conta no menu do aplicativo e apagar os dados locais removendo livros ou desinstalando o aplicativo.",
      ] },
      { heading: "13. Alterações", paragraphs: [
        "Esta política poderá ser atualizada para refletir mudanças no aplicativo, nos serviços utilizados ou em requisitos legais. A data da revisão mais recente é indicada nesta página.",
      ] },
      { heading: "14. Contato", paragraphs: [
        "Para questões sobre privacidade ou sobre o funcionamento do Lumeo, utilize o canal de contato oficial informado pela aplicação.",
      ] },
    ],
  },
  "pt-PT": {
    title: "Política de Privacidade", updated: "Última atualização: outubro de 2026.",
    intro: "O Lumeo Android é uma biblioteca pessoal: os seus livros, BD, audiolivros e preferências ficam no dispositivo. Esta política explica o que sai do dispositivo, para quem e porquê: a conta, o Google Drive, as compras do Premium, os anúncios do plano gratuito e as consultas que pede no leitor.",
    sections: [
      { heading: "1. Conta e início de sessão", paragraphs: [
        "Para usar o Lumeo no Android é preciso iniciar sessão com uma conta Google, através do Firebase Authentication (serviço da Google). Neste processo são tratados o identificador da conta, o e-mail, o nome e a fotografia do perfil. O nome e a fotografia aparecem no menu da aplicação.",
      ] },
      { heading: "2. Biblioteca e ficheiros locais", paragraphs: [
        "Escolhe ficheiros PDF, EPUB, CBR e CBZ através do seletor de ficheiros do Android, que dá à aplicação acesso apenas aos itens escolhidos. O Lumeo não pede acesso contínuo a todos os ficheiros do dispositivo.",
        "Os livros, as capas, a organização por género, o progresso, as preferências, os marcadores, os destaques, as anotações e os lembretes de leitura ficam no armazenamento privado da aplicação. O reconhecimento de texto e de balões das BD é feito no próprio dispositivo.",
      ] },
      { heading: "3. Google Drive", paragraphs: [
        "Quando cola um link de uma pasta do Google Drive, o Lumeo acede ao Drive diretamente através da API oficial da Google. Os links públicos podem ser lidos com a chave pública da aplicação; as pastas privadas pedem a sua autorização através do fluxo oficial da Google, que pode ser recusada ou cancelada.",
        "A aplicação pede apenas o âmbito drive.readonly, usado para listar pastas, ler metadados e transferir os ficheiros e capítulos que escolher. O Lumeo não cria, altera, move nem elimina conteúdo no seu Google Drive. O token de acesso fica apenas em memória durante a sessão e não é enviado para servidores do Lumeo.",
        "Os ficheiros transferidos e as capas ficam no armazenamento privado da aplicação para leitura offline. O Lumeo não envia os seus livros, BD, capas nem o conteúdo das suas leituras para servidores próprios.",
      ] },
      { heading: "4. Lumeo Premium e Google Play", paragraphs: [
        "A subscrição é vendida e cobrada pelo Google Play, de acordo com os respetivos termos. O Lumeo não recebe os dados do seu cartão nem de outro meio de pagamento. O preço e a moeda são os indicados pelo Google Play para a sua conta.",
        "Para confirmar uma compra, a aplicação envia o token da compra e o produto às nossas funções no Firebase (Cloud Functions), que consultam o Google Play. No Cloud Firestore ficam o token associado ao identificador da sua conta, o produto, o estado e a data de validade. Ao Google Play enviamos um código derivado da sua conta, que não revela quem é, para associar a compra à conta certa.",
        "O cancelamento é feito no Google Play: o Premium continua até ao fim do período pago. Quando a subscrição expira, é reembolsada ou revogada, a conta volta ao plano gratuito. O dispositivo guarda a última resposta do servidor para funcionar sem ligação.",
      ] },
      { heading: "5. Compras anteriores na Hotmart", paragraphs: [
        "Quem comprou o Lumeo na Hotmart mantém o acesso. A Hotmart informa-nos da compra e guardamos no Cloud Firestore apenas um código irreversível (hash) do e-mail do comprador, o produto, a encomenda e o estado da compra. Esse código é comparado com o e-mail verificado da conta que inicia sessão na aplicação. O tratamento feito pela própria Hotmart segue a respetiva política.",
      ] },
      { heading: "6. Anúncios no plano gratuito", paragraphs: [
        "Quando os anúncios estão ativados na aplicação, o plano gratuito mostra faixas do Google AdMob em Início, Biblioteca e Explorar. Nunca aparecem nos leitores, nos audiolivros nem nas definições, e as contas Premium não veem anúncios.",
        "A Google pode tratar o identificador de publicidade do Android, o endereço IP, dados do dispositivo e a interação com os anúncios, de acordo com as respetivas políticas. Nas regiões em que a lei o exige, surge um formulário de consentimento da Google antes dos anúncios, que pode rever em Lumeo Premium, na opção Privacidade e anúncios, quando disponível. O identificador de publicidade pode ser reposto ou eliminado nas definições do Android.",
      ] },
      { heading: "7. Consultas no leitor", paragraphs: [
        "Apenas quando o pede: a tradução envia o excerto selecionado ao serviço MyMemory; o significado envia a palavra à Free Dictionary API (dictionaryapi.dev); e a pesquisa abre o texto selecionado no Google. Estes serviços seguem as respetivas políticas. Não use estas opções em excertos que não queira partilhar.",
      ] },
      { heading: "8. Diagnóstico", paragraphs: [
        "O Lumeo não adiciona ferramentas próprias de análise de utilização nem de relatórios de falhas. O diagnóstico das definições só é copiado quando toca no botão e só sai do dispositivo se decidir enviá-lo.",
      ] },
      { heading: "9. Utilização limitada dos dados Google", paragraphs: [
        "O acesso aos dados do Google Drive segue a Google API Services User Data Policy, incluindo os requisitos de Limited Use. As informações recebidas do Drive são usadas apenas para fornecer a importação e a reprodução que pediu e não são vendidas nem usadas para publicidade.",
      ] },
      { heading: "10. Partilha", paragraphs: [
        "O Lumeo não vende dados pessoais. Os dados aqui descritos são tratados pelos serviços necessários ao funcionamento: Google (Firebase, Google Drive, Google Play e AdMob), Hotmart e, quando pede uma consulta, MyMemory e Free Dictionary API. Estes serviços podem tratar dados fora do seu país.",
      ] },
      { heading: "11. Conservação e segurança", paragraphs: [
        "Os dados locais ficam no dispositivo até os remover ou desinstalar a aplicação. Os dados da conta e das compras ficam no servidor enquanto forem necessários para confirmar o Premium e cumprir obrigações legais, ou até um pedido de eliminação.",
        "A comunicação usa ligações seguras. No servidor, cada conta só pode ler o seu próprio estado do Premium, e a aplicação não o pode alterar. Nenhum sistema, contudo, pode garantir segurança absoluta.",
      ] },
      { heading: "12. Os seus direitos", paragraphs: [
        "De acordo com a lei aplicável, como o RGPD na União Europeia e a LGPD no Brasil, pode pedir o acesso, a retificação ou o apagamento dos seus dados, opor-se a um tratamento e retirar um consentimento. A eliminação da conta e dos dados no servidor é feita a pedido, através do canal de contacto abaixo.",
        "Pode também revogar o acesso do Lumeo ao Google Drive na sua Conta Google, terminar sessão no menu da aplicação e apagar os dados locais removendo livros ou desinstalando a aplicação.",
      ] },
      { heading: "13. Alterações", paragraphs: [
        "Esta política poderá ser atualizada para refletir alterações na aplicação, nos serviços utilizados ou em requisitos legais. A data da revisão mais recente é indicada nesta página.",
      ] },
      { heading: "14. Contacto", paragraphs: [
        "Para questões sobre privacidade ou sobre o funcionamento do Lumeo, utilize o canal de contacto oficial indicado pela aplicação.",
      ] },
    ],
  },
  "en-US": {
    title: "Privacy Policy", updated: "Last updated: October 2026.",
    intro: "Lumeo for Android is a personal library: your books, comics, audiobooks and preferences stay on your device. This policy explains what leaves the device, who receives it and why: your account, Google Drive, Premium purchases, ads on the free plan and the lookups you ask for in the reader.",
    sections: [
      { heading: "1. Account and sign-in", paragraphs: [
        "To use Lumeo on Android you sign in with a Google account through Firebase Authentication (a Google service). This handles your account identifier, email address, name and profile photo. Your name and photo appear in the app's menu.",
      ] },
      { heading: "2. Library and local files", paragraphs: [
        "You choose PDF, EPUB, CBR and CBZ files through the Android file picker, which gives the app access only to the items you choose. Lumeo does not ask for ongoing access to all the files on your device.",
        "Books, covers, genre organization, progress, preferences, bookmarks, highlights, notes and reading reminders are kept in the app's private storage. Text and speech-balloon recognition in comics runs on the device itself.",
      ] },
      { heading: "3. Google Drive", paragraphs: [
        "When you paste a Google Drive folder link, Lumeo reaches Drive directly through Google's official API. Public links can be read with the app's public key; private folders ask for your authorization through Google's official flow, which you can refuse or cancel.",
        "The app only requests the drive.readonly scope, used to list folders, read metadata and download the files and chapters you choose. Lumeo does not create, change, move or delete anything in your Google Drive. The access token stays in memory during the session and is not sent to Lumeo servers.",
        "Downloaded files and covers are kept in the app's private storage for offline reading. Lumeo does not send your books, comics, covers or the content of your reading to its own servers.",
      ] },
      { heading: "4. Lumeo Premium and Google Play", paragraphs: [
        "The subscription is sold and billed by Google Play, under its terms. Lumeo does not receive your card or other payment details. The price and currency are those Google Play shows for your account.",
        "To confirm a purchase, the app sends the purchase token and product to our functions on Firebase (Cloud Functions), which check with Google Play. Cloud Firestore keeps the token linked to your account identifier, the product, its status and expiry date. We send Google Play a code derived from your account, which does not reveal who you are, to tie the purchase to the right account.",
        "You cancel on Google Play, and Premium stays on until the end of the paid period. When the subscription expires, is refunded or is revoked, the account returns to the free plan. The device keeps the server's last answer so it works offline.",
      ] },
      { heading: "5. Earlier purchases through Hotmart", paragraphs: [
        "People who bought Lumeo through Hotmart keep their access. Hotmart notifies us of the purchase, and Cloud Firestore keeps only an irreversible code (hash) of the buyer's email, the product, the order and its status. That code is compared with the verified email of the account signing in to the app. Hotmart's own handling follows its policy.",
      ] },
      { heading: "6. Ads on the free plan", paragraphs: [
        "When ads are turned on in the app, the free plan shows Google AdMob banners on Home, Library and Explore. They never appear in the readers, audiobooks or settings, and Premium accounts see no ads.",
        "Google may process the Android advertising ID, IP address, device data and interaction with ads, under its policies. Where the law requires it, a Google consent form appears before ads, and you can review it in Lumeo Premium under Privacy and ads, when available. You can reset or delete the advertising ID in Android settings.",
      ] },
      { heading: "7. Lookups in the reader", paragraphs: [
        "Only when you ask: translating sends the selected passage to the MyMemory service; looking up a meaning sends the word to the Free Dictionary API (dictionaryapi.dev); and searching opens the selected text on Google. These services follow their own policies. Do not use these options on passages you do not want to share.",
      ] },
      { heading: "8. Diagnostics", paragraphs: [
        "Lumeo adds no usage analytics or crash reporting tools of its own. The diagnostics in settings are copied only when you tap the button, and leave the device only if you choose to send them.",
      ] },
      { heading: "9. Limited use of Google data", paragraphs: [
        "Access to Google Drive data follows the Google API Services User Data Policy, including the Limited Use requirements. Information received from Drive is used only to provide the import and playback you asked for, and is neither sold nor used for advertising.",
      ] },
      { heading: "10. Sharing", paragraphs: [
        "Lumeo does not sell personal data. The data described here is handled by the services the app needs to work: Google (Firebase, Google Drive, Google Play and AdMob), Hotmart and, when you ask for a lookup, MyMemory and the Free Dictionary API. These services may process data outside your country.",
      ] },
      { heading: "11. Retention and security", paragraphs: [
        "Local data stays on the device until you remove it or uninstall the app. Account and purchase data stays on the server for as long as needed to confirm Premium and meet legal obligations, or until you ask for it to be deleted.",
        "Communication uses secure connections. On the server, each account can read only its own Premium status, and the app cannot change it. No system, however, can guarantee absolute security.",
      ] },
      { heading: "12. Your rights", paragraphs: [
        "Under applicable law, such as the GDPR in the European Union and the LGPD in Brazil, you can ask to access, correct or delete your data, object to processing and withdraw consent. Your account and server data are deleted on request, through the contact channel below.",
        "You can also revoke Lumeo's access to Google Drive in your Google Account, sign out from the app's menu and erase local data by removing books or uninstalling the app.",
      ] },
      { heading: "13. Changes", paragraphs: [
        "This policy may be updated to reflect changes in the app, the services used or legal requirements. The date of the latest revision is shown on this page.",
      ] },
      { heading: "14. Contact", paragraphs: [
        "For questions about privacy or how Lumeo works, use the official contact channel provided by the app.",
      ] },
    ],
  },
  es: {
    title: "Política de Privacidad", updated: "Última actualización: octubre de 2026.",
    intro: "Lumeo para Android es una biblioteca personal: tus libros, cómics, audiolibros y preferencias se quedan en el dispositivo. Esta política explica qué sale del dispositivo, quién lo recibe y por qué: la cuenta, Google Drive, las compras de Premium, los anuncios del plan gratuito y las consultas que pides en el lector.",
    sections: [
      { heading: "1. Cuenta e inicio de sesión", paragraphs: [
        "Para usar Lumeo en Android debes iniciar sesión con una cuenta de Google, mediante Firebase Authentication (un servicio de Google). En este proceso se tratan el identificador de la cuenta, el correo electrónico, el nombre y la foto de perfil. El nombre y la foto aparecen en el menú de la aplicación.",
      ] },
      { heading: "2. Biblioteca y archivos locales", paragraphs: [
        "Eliges archivos PDF, EPUB, CBR y CBZ con el selector de archivos de Android, que da a la aplicación acceso solo a los elementos elegidos. Lumeo no pide acceso continuo a todos los archivos del dispositivo.",
        "Los libros, portadas, organización por género, progreso, preferencias, marcadores, resaltados, notas y recordatorios de lectura se guardan en el almacenamiento privado de la aplicación. El reconocimiento de texto y de globos de los cómics se realiza en el propio dispositivo.",
      ] },
      { heading: "3. Google Drive", paragraphs: [
        "Cuando pegas un enlace de una carpeta de Google Drive, Lumeo accede a Drive directamente mediante la API oficial de Google. Los enlaces públicos pueden leerse con la clave pública de la aplicación; las carpetas privadas piden tu autorización mediante el flujo oficial de Google, que puedes rechazar o cancelar.",
        "La aplicación solo solicita el permiso drive.readonly, usado para listar carpetas, leer metadatos y descargar los archivos y capítulos que elijas. Lumeo no crea, cambia, mueve ni elimina contenido en tu Google Drive. El token de acceso se mantiene solo en memoria durante la sesión y no se envía a servidores de Lumeo.",
        "Los archivos descargados y las portadas se guardan en el almacenamiento privado de la aplicación para la lectura sin conexión. Lumeo no envía tus libros, cómics, portadas ni el contenido de tus lecturas a servidores propios.",
      ] },
      { heading: "4. Lumeo Premium y Google Play", paragraphs: [
        "La suscripción la vende y la cobra Google Play, según sus condiciones. Lumeo no recibe los datos de tu tarjeta ni de otro medio de pago. El precio y la moneda son los que indica Google Play para tu cuenta.",
        "Para confirmar una compra, la aplicación envía el token de compra y el producto a nuestras funciones en Firebase (Cloud Functions), que consultan a Google Play. En Cloud Firestore se guardan el token vinculado al identificador de tu cuenta, el producto, el estado y la fecha de caducidad. A Google Play le enviamos un código derivado de tu cuenta, que no revela quién eres, para vincular la compra a la cuenta correcta.",
        "La cancelación se hace en Google Play: Premium sigue activo hasta el final del período pagado. Cuando la suscripción caduca, se reembolsa o se revoca, la cuenta vuelve al plan gratuito. El dispositivo guarda la última respuesta del servidor para funcionar sin conexión.",
      ] },
      { heading: "5. Compras anteriores en Hotmart", paragraphs: [
        "Quien compró Lumeo en Hotmart mantiene su acceso. Hotmart nos avisa de la compra y guardamos en Cloud Firestore solo un código irreversible (hash) del correo del comprador, el producto, el pedido y el estado de la compra. Ese código se compara con el correo verificado de la cuenta que inicia sesión en la aplicación. El tratamiento que hace Hotmart sigue su propia política.",
      ] },
      { heading: "6. Anuncios en el plan gratuito", paragraphs: [
        "Cuando los anuncios están activados en la aplicación, el plan gratuito muestra banners de Google AdMob en Inicio, Biblioteca y Explorar. Nunca aparecen en los lectores, los audiolibros ni los ajustes, y las cuentas Premium no ven anuncios.",
        "Google puede tratar el identificador de publicidad de Android, la dirección IP, datos del dispositivo y la interacción con los anuncios, según sus políticas. Donde la ley lo exige, aparece un formulario de consentimiento de Google antes de los anuncios, que puedes revisar en Lumeo Premium, en la opción Privacidad y anuncios, cuando esté disponible. Puedes restablecer o eliminar el identificador de publicidad en los ajustes de Android.",
      ] },
      { heading: "7. Consultas en el lector", paragraphs: [
        "Solo cuando lo pides: la traducción envía el fragmento seleccionado al servicio MyMemory; el significado envía la palabra a Free Dictionary API (dictionaryapi.dev); y la búsqueda abre el texto seleccionado en Google. Estos servicios siguen sus propias políticas. No uses estas opciones con fragmentos que no quieras compartir.",
      ] },
      { heading: "8. Diagnóstico", paragraphs: [
        "Lumeo no añade herramientas propias de análisis de uso ni de informes de fallos. El diagnóstico de los ajustes solo se copia cuando tocas el botón, y solo sale del dispositivo si decides enviarlo.",
      ] },
      { heading: "9. Uso limitado de los datos de Google", paragraphs: [
        "El acceso a los datos de Google Drive sigue la Google API Services User Data Policy, incluidos los requisitos de Limited Use. La información recibida de Drive se usa solo para ofrecer la importación y la reproducción que pediste, y no se vende ni se usa para publicidad.",
      ] },
      { heading: "10. Datos compartidos", paragraphs: [
        "Lumeo no vende datos personales. Los datos descritos aquí los tratan los servicios necesarios para el funcionamiento: Google (Firebase, Google Drive, Google Play y AdMob), Hotmart y, cuando pides una consulta, MyMemory y Free Dictionary API. Estos servicios pueden tratar datos fuera de tu país.",
      ] },
      { heading: "11. Conservación y seguridad", paragraphs: [
        "Los datos locales se quedan en el dispositivo hasta que los elimines o desinstales la aplicación. Los datos de la cuenta y de las compras se quedan en el servidor mientras sean necesarios para confirmar Premium y cumplir obligaciones legales, o hasta una solicitud de eliminación.",
        "La comunicación usa conexiones seguras. En el servidor, cada cuenta solo puede leer su propio estado de Premium, y la aplicación no puede cambiarlo. Sin embargo, ningún sistema puede garantizar una seguridad absoluta.",
      ] },
      { heading: "12. Tus derechos", paragraphs: [
        "Según la ley aplicable, como el RGPD en la Unión Europea y la LGPD en Brasil, puedes pedir el acceso, la rectificación o la supresión de tus datos, oponerte a un tratamiento y retirar un consentimiento. La eliminación de la cuenta y de los datos del servidor se hace a petición, por el canal de contacto indicado abajo.",
        "También puedes revocar el acceso de Lumeo a Google Drive en tu cuenta de Google, cerrar sesión en el menú de la aplicación y borrar los datos locales eliminando libros o desinstalando la aplicación.",
      ] },
      { heading: "13. Cambios", paragraphs: [
        "Esta política puede actualizarse para reflejar cambios en la aplicación, en los servicios utilizados o en requisitos legales. La fecha de la revisión más reciente se indica en esta página.",
      ] },
      { heading: "14. Contacto", paragraphs: [
        "Para cuestiones sobre privacidad o sobre el funcionamiento de Lumeo, utiliza el canal de contacto oficial indicado por la aplicación.",
      ] },
    ],
  },
};
