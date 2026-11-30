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
    title: "Política de Privacidade", updated: "Última atualização: 24 de novembro de 2026.",
    intro: "O Lumeo Android é uma biblioteca pessoal: seus livros, HQs, audiolivros e preferências ficam no dispositivo. Esta política explica o que sai do dispositivo, para quem e por quê: a conta, o Google Drive, as compras do Premium, os anúncios do plano gratuito e as consultas que você pede no leitor.",
    sections: [
      { heading: "1. Conta e entrada", paragraphs: [
        "Para usar o Lumeo no Android é preciso entrar com uma conta Google, pelo Firebase Authentication (serviço do Google). Nesse processo são tratados o identificador da conta, o e-mail, o nome e a foto do perfil. O nome e a foto aparecem no menu do aplicativo.",
      ] },
      { heading: "2. Biblioteca e arquivos locais", paragraphs: [
        "Você escolhe arquivos PDF, EPUB, CBR, CBZ e MP3 pelo seletor de arquivos do Android, que dá ao aplicativo acesso somente aos itens escolhidos. O Lumeo não pede acesso contínuo a todos os arquivos do aparelho.",
        "Os livros, capas, organização por gênero, progresso, preferências, marcadores, destaques, anotações e lembretes de leitura ficam no armazenamento privado do aplicativo. O reconhecimento de texto e de balões das HQs é feito no próprio dispositivo.",
      ] },
      { heading: "3. Google Drive", paragraphs: [
        "Quando você cola um link de uma pasta do Google Drive, o Lumeo acessa o Drive diretamente pela API oficial do Google. Links públicos podem ser lidos com a chave pública do aplicativo; pastas privadas pedem sua autorização pelo fluxo oficial do Google, que pode ser recusada ou cancelada.",
        "O aplicativo pede somente o escopo drive.readonly, usado para listar pastas, ler metadados e baixar os arquivos e capítulos que você escolher. O Lumeo não cria, altera, move ou exclui conteúdo no seu Google Drive. O token de acesso fica apenas em memória durante a sessão e não é enviado a servidores do Lumeo.",
        "Os arquivos baixados e as capas ficam no armazenamento privado do aplicativo para leitura offline. O Lumeo não envia seus livros, HQs, capas ou o conteúdo das suas leituras a servidores próprios.",
      ] },
      { heading: "4. Lumeo Premium e Google Play", paragraphs: [
        "A assinatura Premium é anual, com renovação automática até o cancelamento, e é vendida e cobrada pelo Google Play, de acordo com os termos dele. O Lumeo não recebe os dados do seu cartão ou de outro meio de pagamento. O preço e a moeda são os informados pelo Google Play para a sua conta.",
        "Para confirmar uma compra, o aplicativo envia o token da compra e o produto ao servidor do Lumeo (funções e banco de dados no Supabase), que confere o seu login do Firebase Authentication e consulta o Google Play. No servidor ficam o token vinculado ao identificador da sua conta, o produto, o estado e a data de validade. Ao Google Play enviamos um código derivado da sua conta, que não revela quem você é, para ligar a compra à conta certa.",
        "O cancelamento é feito no Google Play: o Premium continua até o fim do período pago. Quando a assinatura expira, é reembolsada ou revogada, a conta volta ao plano gratuito. O dispositivo guarda a última resposta do servidor para funcionar sem conexão.",
      ] },
      { heading: "5. Anúncios e vídeos premiados", paragraphs: [
        "Quando os anúncios estão ativados no aplicativo, o Lumeo mostra banners do Google AdMob na biblioteca, em Explorar, nas sinopses e nos audiolivros. Nos leitores, aparecem só em espaço livre abaixo do conteúdo, sem cobrir páginas ou balões. Os banners aparecem apenas no plano gratuito; o Premium não mostra anúncios, nem vídeos premiados, e dispensa os limites do plano gratuito.",
        "Vídeos premiados são opcionais: liberam 2 downloads de livros, HQs ou mangás das suas pastas, a importação de um link do Google Drive, mais 3 capítulos de audiolivros das suas pastas (os 3 primeiros capítulos são grátis) ou uma importação de arquivo do aparelho (as importações alternam entre uma com vídeo e uma grátis). Para validar cada vídeo, o Google envia ao servidor do Lumeo (Supabase) uma confirmação assinada, com um código derivado da sua conta. No servidor ficam os seus créditos, os links usados nos últimos 30 dias, os capítulos de audiolivros já liberados e o identificador da transação; de links e capítulos guardamos só um código calculado a partir da pasta ou do arquivo do Drive, nunca o nome nem o conteúdo. Dos arquivos do aparelho o servidor recebe apenas um identificador aleatório por importação: o arquivo nunca sai do dispositivo. Para permitir a importação gratuita sem internet, o servidor pode guardar uma autorização de uso único para o seu aparelho.",
        "O Google pode tratar o identificador de publicidade do Android, o endereço IP, dados do dispositivo e a interação com os anúncios, conforme as políticas dele. Nas regiões em que a lei exige, um formulário de consentimento do Google aparece antes dos anúncios, e você pode revê-lo em Lumeo Premium, na opção Privacidade e anúncios, quando disponível. O identificador de publicidade pode ser redefinido ou excluído nas configurações do Android.",
      ] },
      { heading: "6. Consultas no leitor", paragraphs: [
        "Somente quando você pede: a tradução envia o trecho selecionado ao serviço MyMemory; o significado envia a palavra ao Free Dictionary API (dictionaryapi.dev); e a pesquisa abre o texto selecionado no Google. Esses serviços seguem as próprias políticas. Não use essas opções em trechos que não queira compartilhar.",
      ] },
      { heading: "7. Diagnóstico", paragraphs: [
        "O Lumeo não adiciona ferramentas próprias de análise de uso ou de relatórios de falhas. O diagnóstico das configurações só é copiado quando você toca no botão, e só sai do aparelho se você decidir enviá-lo.",
      ] },
      { heading: "8. Uso limitado dos dados Google", paragraphs: [
        "O acesso aos dados do Google Drive segue a Google API Services User Data Policy, incluindo os requisitos de Limited Use. As informações recebidas do Drive são usadas somente para fornecer a importação e a reprodução que você pediu, e não são vendidas nem usadas para publicidade.",
      ] },
      { heading: "9. Compartilhamento", paragraphs: [
        "O Lumeo não vende dados pessoais. Os dados descritos aqui são tratados pelos serviços necessários ao funcionamento: Google (Firebase Authentication, Google Drive, Google Play e, quando os anúncios estão ativados, AdMob), Supabase (que hospeda o servidor e o banco de dados do Lumeo) e, quando você pede uma consulta, MyMemory e Free Dictionary API. Esses serviços podem tratar dados fora do seu país.",
      ] },
      { heading: "10. Conservação e segurança", paragraphs: [
        "Os arquivos e dados locais são mantidos no dispositivo. No servidor, são mantidos dados de conta, compras e, quando utilizados, créditos e registros de vídeos premiados. Esta política não fixa um prazo de conservação nem promete eliminação automática. A solicitação de exclusão é registrada com protocolo; antes da execução definitiva, devem ser avaliadas obrigações legais, direitos de compras e dados sem titularidade definida. A aprovação não é automática. Eventuais registros retidos e identificadores mínimos que impedem a recriação de dados exigem justificativa, acesso restrito e condição de revisão informados ao titular.",
        "A comunicação usa conexões seguras. No servidor, cada conta só pode ler o próprio estado do Premium, e o aplicativo não pode alterá-lo. Nenhum sistema, contudo, pode garantir segurança absoluta.",
      ] },
      { heading: "11. Seus direitos", paragraphs: [
        "Você pode solicitar acesso, correção ou exclusão dos seus dados, opor-se ao tratamento e retirar consentimento conforme a lei aplicável. Para excluir conta e dados, use Configurações → Excluir conta e dados e confirme novamente a mesma conta Google. Fora do aplicativo, consulte https://lumeo-livros.vercel.app/excluir-conta ou envie seu pedido a delima20k@gmail.com; não é necessário reinstalar o aplicativo. O suporte verificará a titularidade por confirmação enviada ao endereço registrado, sem pedir senha ou códigos de login do Google.",
        "Você também pode revogar o acesso do Lumeo ao Google Drive na sua Conta Google, sair da conta no menu do aplicativo e apagar os dados locais removendo livros ou desinstalando o aplicativo.",
        "Sair da conta, revogar o acesso ao Google Drive ou remover os dados locais não exclui a conta no Firebase nem os registros de compras no servidor. A exclusão de dados também não deve ser confundida com o cancelamento da assinatura, que é feito no Google Play.",
        "Após o pedido confirmado no aplicativo, o uso da conta é interrompido e os dados privados identificados como dessa conta são removidos do aparelho. A limpeza em outros aparelhos depende de sua execução e confirmação; não apagamos remotamente dispositivos desconectados. A biblioteca antiga compartilhada é preservada para revisão, sem apagar dados de outras contas. Os arquivos originais do Google Drive, arquivos externos e backups exportados não são apagados. Excluir a conta não cancela automaticamente assinaturas nem gera reembolso. Compras anteriores e restauração de compras exigem avaliação antes da exclusão definitiva.",
      ] },
      { heading: "12. Alterações", paragraphs: [
        "Esta política poderá ser atualizada para refletir mudanças no aplicativo, nos serviços utilizados ou em requisitos legais. A data da revisão mais recente é indicada nesta página.",
      ] },
      { heading: "13. Contato", paragraphs: [
        "Nome público do serviço: Lumeo Android. E-mail oficial de contato, suporte e privacidade: delima20k@gmail.com.",
      ] },
    ],
  },
  "pt-PT": {
    title: "Política de Privacidade", updated: "Última atualização: 24 de novembro de 2026.",
    intro: "O Lumeo Android é uma biblioteca pessoal: os seus livros, BD, audiolivros e preferências ficam no dispositivo. Esta política explica o que sai do dispositivo, para quem e porquê: a conta, o Google Drive, as compras do Premium, os anúncios do plano gratuito e as consultas que pede no leitor.",
    sections: [
      { heading: "1. Conta e início de sessão", paragraphs: [
        "Para usar o Lumeo no Android é preciso iniciar sessão com uma conta Google, através do Firebase Authentication (serviço da Google). Neste processo são tratados o identificador da conta, o e-mail, o nome e a fotografia do perfil. O nome e a fotografia aparecem no menu da aplicação.",
      ] },
      { heading: "2. Biblioteca e ficheiros locais", paragraphs: [
        "Escolhe ficheiros PDF, EPUB, CBR, CBZ e MP3 através do seletor de ficheiros do Android, que dá à aplicação acesso apenas aos itens escolhidos. O Lumeo não pede acesso contínuo a todos os ficheiros do dispositivo.",
        "Os livros, as capas, a organização por género, o progresso, as preferências, os marcadores, os destaques, as anotações e os lembretes de leitura ficam no armazenamento privado da aplicação. O reconhecimento de texto e de balões das BD é feito no próprio dispositivo.",
      ] },
      { heading: "3. Google Drive", paragraphs: [
        "Quando cola um link de uma pasta do Google Drive, o Lumeo acede ao Drive diretamente através da API oficial da Google. Os links públicos podem ser lidos com a chave pública da aplicação; as pastas privadas pedem a sua autorização através do fluxo oficial da Google, que pode ser recusada ou cancelada.",
        "A aplicação pede apenas o âmbito drive.readonly, usado para listar pastas, ler metadados e transferir os ficheiros e capítulos que escolher. O Lumeo não cria, altera, move nem elimina conteúdo no seu Google Drive. O token de acesso fica apenas em memória durante a sessão e não é enviado para servidores do Lumeo.",
        "Os ficheiros transferidos e as capas ficam no armazenamento privado da aplicação para leitura offline. O Lumeo não envia os seus livros, BD, capas nem o conteúdo das suas leituras para servidores próprios.",
      ] },
      { heading: "4. Lumeo Premium e Google Play", paragraphs: [
        "A subscrição Premium é anual, com renovação automática até ao cancelamento, e é vendida e cobrada pelo Google Play, de acordo com os respetivos termos. O Lumeo não recebe os dados do seu cartão nem de outro meio de pagamento. O preço e a moeda são os indicados pelo Google Play para a sua conta.",
        "Para confirmar uma compra, a aplicação envia o token da compra e o produto ao servidor do Lumeo (funções e base de dados no Supabase), que confirma o seu início de sessão no Firebase Authentication e consulta o Google Play. No servidor ficam o token associado ao identificador da sua conta, o produto, o estado e a data de validade. Ao Google Play enviamos um código derivado da sua conta, que não revela quem é, para associar a compra à conta certa.",
        "O cancelamento é feito no Google Play: o Premium continua até ao fim do período pago. Quando a subscrição expira, é reembolsada ou revogada, a conta volta ao plano gratuito. O dispositivo guarda a última resposta do servidor para funcionar sem ligação.",
      ] },
      { heading: "5. Anúncios e vídeos premiados", paragraphs: [
        "Quando os anúncios estão ativados na aplicação, o Lumeo mostra faixas do Google AdMob na biblioteca, em Explorar, nas sinopses e nos audiolivros. Nos leitores, aparecem apenas em espaço livre abaixo do conteúdo, sem cobrir páginas nem balões. As faixas aparecem apenas no plano gratuito; o Premium não mostra anúncios, nem vídeos premiados, e dispensa os limites do plano gratuito.",
        "Os vídeos premiados são opcionais: desbloqueiam 2 transferências de livros, BD ou mangá das suas pastas, a importação de um link do Google Drive, mais 3 capítulos de audiolivros das suas pastas (os 3 primeiros capítulos são gratuitos) ou uma importação de ficheiro do dispositivo (as importações alternam entre uma com vídeo e uma gratuita). Para validar cada vídeo, a Google envia ao servidor do Lumeo (Supabase) uma confirmação assinada, com um código derivado da sua conta. No servidor ficam os seus créditos, os links usados nos últimos 30 dias, os capítulos de audiolivros já desbloqueados e o identificador da transação; de links e capítulos guardamos apenas um código calculado a partir da pasta ou do ficheiro do Drive, nunca o nome nem o conteúdo. Dos ficheiros do dispositivo o servidor recebe apenas um identificador aleatório por importação: o ficheiro nunca sai do dispositivo. Para permitir a importação gratuita sem internet, o servidor pode guardar uma autorização de utilização única para o seu dispositivo.",
        "A Google pode tratar o identificador de publicidade do Android, o endereço IP, dados do dispositivo e a interação com os anúncios, de acordo com as respetivas políticas. Nas regiões em que a lei o exige, surge um formulário de consentimento da Google antes dos anúncios, que pode rever em Lumeo Premium, na opção Privacidade e anúncios, quando disponível. O identificador de publicidade pode ser reposto ou eliminado nas definições do Android.",
      ] },
      { heading: "6. Consultas no leitor", paragraphs: [
        "Apenas quando o pede: a tradução envia o excerto selecionado ao serviço MyMemory; o significado envia a palavra à Free Dictionary API (dictionaryapi.dev); e a pesquisa abre o texto selecionado no Google. Estes serviços seguem as respetivas políticas. Não use estas opções em excertos que não queira partilhar.",
      ] },
      { heading: "7. Diagnóstico", paragraphs: [
        "O Lumeo não adiciona ferramentas próprias de análise de utilização nem de relatórios de falhas. O diagnóstico das definições só é copiado quando toca no botão e só sai do dispositivo se decidir enviá-lo.",
      ] },
      { heading: "8. Utilização limitada dos dados Google", paragraphs: [
        "O acesso aos dados do Google Drive segue a Google API Services User Data Policy, incluindo os requisitos de Limited Use. As informações recebidas do Drive são usadas apenas para fornecer a importação e a reprodução que pediu e não são vendidas nem usadas para publicidade.",
      ] },
      { heading: "9. Partilha", paragraphs: [
        "O Lumeo não vende dados pessoais. Os dados aqui descritos são tratados pelos serviços necessários ao funcionamento: Google (Firebase Authentication, Google Drive, Google Play e, quando os anúncios estão ativados, AdMob), Supabase (que aloja o servidor e a base de dados do Lumeo) e, quando pede uma consulta, MyMemory e Free Dictionary API. Estes serviços podem tratar dados fora do seu país.",
      ] },
      { heading: "10. Conservação e segurança", paragraphs: [
        "Os ficheiros e dados locais são mantidos no dispositivo. No servidor, são mantidos dados da conta, compras e, quando utilizados, créditos e registos de vídeos premiados. Esta política não fixa um prazo de conservação nem promete eliminação automática. O pedido de eliminação é registado com uma referência; antes da execução definitiva, devem ser avaliadas obrigações legais, direitos de compras e dados sem titularidade definida. A aprovação não é automática. Os registos eventualmente conservados e os identificadores mínimos para impedir a recriação de dados exigem justificação, acesso restrito e condição de revisão comunicados ao titular.",
        "A comunicação usa ligações seguras. No servidor, cada conta só pode ler o seu próprio estado do Premium, e a aplicação não o pode alterar. Nenhum sistema, contudo, pode garantir segurança absoluta.",
      ] },
      { heading: "11. Os seus direitos", paragraphs: [
        "Pode pedir acesso, retificação ou apagamento dos seus dados, opor-se ao tratamento e retirar consentimento nos termos da lei aplicável. Para eliminar conta e dados, use Definições → Eliminar conta e dados e confirme novamente a mesma conta Google. Fora da aplicação, consulte https://lumeo-livros.vercel.app/excluir-conta#pt-PT ou envie o pedido a delima20k@gmail.com; não é necessário reinstalar a aplicação. O apoio verificará a titularidade através de confirmação enviada ao endereço registado, sem pedir palavra-passe ou códigos de início de sessão do Google.",
        "Pode também revogar o acesso do Lumeo ao Google Drive na sua Conta Google, terminar sessão no menu da aplicação e apagar os dados locais removendo livros ou desinstalando a aplicação.",
        "Terminar sessão, revogar o acesso ao Google Drive ou remover os dados locais não elimina a conta no Firebase nem os registos de compras no servidor. A eliminação de dados também não deve ser confundida com o cancelamento da subscrição, que é feito no Google Play.",
        "Após o pedido confirmado na aplicação, a utilização da conta é interrompida e os dados privados identificados como pertencentes a essa conta são removidos do dispositivo. A limpeza noutros dispositivos depende da sua execução e confirmação; não apagamos remotamente dispositivos desligados. A biblioteca antiga partilhada é preservada para revisão, sem apagar dados de outras contas. Os ficheiros originais do Google Drive, ficheiros externos e cópias de segurança exportadas não são apagados. Eliminar a conta não cancela automaticamente subscrições nem gera reembolso. Compras anteriores e restauro de compras exigem avaliação antes da eliminação definitiva.",
      ] },
      { heading: "12. Alterações", paragraphs: [
        "Esta política poderá ser atualizada para refletir alterações na aplicação, nos serviços utilizados ou em requisitos legais. A data da revisão mais recente é indicada nesta página.",
      ] },
      { heading: "13. Contacto", paragraphs: [
        "Nome público do serviço: Lumeo Android. E-mail oficial de contacto, apoio e privacidade: delima20k@gmail.com.",
      ] },
    ],
  },
  "en-US": {
    title: "Privacy Policy", updated: "Last updated: November 24, 2026.",
    intro: "Lumeo for Android is a personal library: your books, comics, audiobooks and preferences stay on your device. This policy explains what leaves the device, who receives it and why: your account, Google Drive, Premium purchases, ads on the free plan and the lookups you ask for in the reader.",
    sections: [
      { heading: "1. Account and sign-in", paragraphs: [
        "To use Lumeo on Android you sign in with a Google account through Firebase Authentication (a Google service). This handles your account identifier, email address, name and profile photo. Your name and photo appear in the app's menu.",
      ] },
      { heading: "2. Library and local files", paragraphs: [
        "You choose PDF, EPUB, CBR, CBZ and MP3 files through the Android file picker, which gives the app access only to the items you choose. Lumeo does not ask for ongoing access to all the files on your device.",
        "Books, covers, genre organization, progress, preferences, bookmarks, highlights, notes and reading reminders are kept in the app's private storage. Text and speech-balloon recognition in comics runs on the device itself.",
      ] },
      { heading: "3. Google Drive", paragraphs: [
        "When you paste a Google Drive folder link, Lumeo reaches Drive directly through Google's official API. Public links can be read with the app's public key; private folders ask for your authorization through Google's official flow, which you can refuse or cancel.",
        "The app only requests the drive.readonly scope, used to list folders, read metadata and download the files and chapters you choose. Lumeo does not create, change, move or delete anything in your Google Drive. The access token stays in memory during the session and is not sent to Lumeo servers.",
        "Downloaded files and covers are kept in the app's private storage for offline reading. Lumeo does not send your books, comics, covers or the content of your reading to its own servers.",
      ] },
      { heading: "4. Lumeo Premium and Google Play", paragraphs: [
        "Premium is an annual subscription that renews automatically until canceled. It is sold and billed by Google Play, under its terms. Lumeo does not receive your card or other payment details. The price and currency are those Google Play shows for your account.",
        "To confirm a purchase, the app sends the purchase token and product to Lumeo's server (functions and database on Supabase), which checks your Firebase Authentication sign-in and asks Google Play. The server keeps the token linked to your account identifier, the product, its status and expiry date. We send Google Play a code derived from your account, which does not reveal who you are, to tie the purchase to the right account.",
        "You cancel on Google Play, and Premium stays on until the end of the paid period. When the subscription expires, is refunded or is revoked, the account returns to the free plan. The device keeps the server's last answer so it works offline.",
      ] },
      { heading: "5. Ads and rewarded videos", paragraphs: [
        "When ads are turned on in the app, Lumeo shows Google AdMob banners in the library, Explore, synopses and audiobooks. In the readers they appear only in free space below the content, never covering pages or speech balloons. Banners appear only on the free plan; Premium shows no ads, no rewarded videos, and removes the free plan's limits.",
        "Rewarded videos are optional: they unlock 2 downloads of books, comics or manga from your folders, the import of one Google Drive link, 3 more audiobook chapters from your folders (the first 3 chapters are free) or one import of a file from your device (imports alternate between one with a video and one free). To validate each video, Google sends Lumeo's server (Supabase) a signed confirmation with a code derived from your account. The server keeps your credits, the links used in the last 30 days, the audiobook chapters already unlocked and the transaction identifier; for links and chapters we keep only a code computed from the Drive folder or file, never its name or content. For files from your device the server only receives a random identifier per import: the file never leaves the device. To allow the free import without internet, the server may keep a single-use authorization for your device.",
        "Google may process the Android advertising ID, IP address, device data and interaction with ads, under its policies. Where the law requires it, a Google consent form appears before ads, and you can review it in Lumeo Premium under Privacy and ads, when available. You can reset or delete the advertising ID in Android settings.",
      ] },
      { heading: "6. Lookups in the reader", paragraphs: [
        "Only when you ask: translating sends the selected passage to the MyMemory service; looking up a meaning sends the word to the Free Dictionary API (dictionaryapi.dev); and searching opens the selected text on Google. These services follow their own policies. Do not use these options on passages you do not want to share.",
      ] },
      { heading: "7. Diagnostics", paragraphs: [
        "Lumeo adds no usage analytics or crash reporting tools of its own. The diagnostics in settings are copied only when you tap the button, and leave the device only if you choose to send them.",
      ] },
      { heading: "8. Limited use of Google data", paragraphs: [
        "Access to Google Drive data follows the Google API Services User Data Policy, including the Limited Use requirements. Information received from Drive is used only to provide the import and playback you asked for, and is neither sold nor used for advertising.",
      ] },
      { heading: "9. Sharing", paragraphs: [
        "Lumeo does not sell personal data. The data described here is handled by the services the app needs to work: Google (Firebase Authentication, Google Drive, Google Play and, when ads are turned on, AdMob), Supabase (which hosts Lumeo's server and database) and, when you ask for a lookup, MyMemory and the Free Dictionary API. These services may process data outside your country.",
      ] },
      { heading: "10. Retention and security", paragraphs: [
        "Local files and data are kept on your device. The server keeps account and purchase data and, when used, credits and rewarded-video records. This policy does not set a retention period and does not promise automatic deletion. Deletion requests receive a reference number; legal obligations, purchase rights and data with uncertain ownership must be reviewed before permanent execution. Approval is not automatic. Any retained records and minimal identifiers preventing data recreation require a documented justification, restricted access and a review condition communicated to you.",
        "Communication uses secure connections. On the server, each account can read only its own Premium status, and the app cannot change it. No system, however, can guarantee absolute security.",
      ] },
      { heading: "11. Your rights", paragraphs: [
        "You can request access, correction or deletion of your data, object to processing and withdraw consent under applicable law. To delete your account and data, use Settings → Delete account and data and verify the same Google account again. Outside the app, visit https://lumeo-livros.vercel.app/excluir-conta#en or send your request to delima20k@gmail.com; reinstalling the app is not required. Support will verify ownership through a confirmation sent to the registered address, without asking for your password or Google sign-in codes.",
        "You can also revoke Lumeo's access to Google Drive in your Google Account, sign out from the app's menu and erase local data by removing books or uninstalling the app.",
        "Signing out, revoking Google Drive access or removing local data does not delete your Firebase account or server purchase records. Deleting data is also separate from canceling a subscription, which is done through Google Play.",
        "After a confirmed request in the app, account use is stopped and private data identified as belonging to that account is removed from the device. Cleanup on other devices requires execution and confirmation there; we do not remotely erase disconnected devices. The older shared library is preserved for review without deleting other accounts' data. Original Google Drive files, external files and exported backups are not deleted. Account deletion does not automatically cancel subscriptions or issue a refund. Earlier purchases and purchase restoration require review before permanent deletion.",
      ] },
      { heading: "12. Changes", paragraphs: [
        "This policy may be updated to reflect changes in the app, the services used or legal requirements. The date of the latest revision is shown on this page.",
      ] },
      { heading: "13. Contact", paragraphs: [
        "Public service name: Lumeo Android. Official contact, support and privacy email: delima20k@gmail.com.",
      ] },
    ],
  },
  es: {
    title: "Política de Privacidad", updated: "Última actualización: 24 de noviembre de 2026.",
    intro: "Lumeo para Android es una biblioteca personal: tus libros, cómics, audiolibros y preferencias se quedan en el dispositivo. Esta política explica qué sale del dispositivo, quién lo recibe y por qué: la cuenta, Google Drive, las compras de Premium, los anuncios del plan gratuito y las consultas que pides en el lector.",
    sections: [
      { heading: "1. Cuenta e inicio de sesión", paragraphs: [
        "Para usar Lumeo en Android debes iniciar sesión con una cuenta de Google, mediante Firebase Authentication (un servicio de Google). En este proceso se tratan el identificador de la cuenta, el correo electrónico, el nombre y la foto de perfil. El nombre y la foto aparecen en el menú de la aplicación.",
      ] },
      { heading: "2. Biblioteca y archivos locales", paragraphs: [
        "Eliges archivos PDF, EPUB, CBR, CBZ y MP3 con el selector de archivos de Android, que da a la aplicación acceso solo a los elementos elegidos. Lumeo no pide acceso continuo a todos los archivos del dispositivo.",
        "Los libros, portadas, organización por género, progreso, preferencias, marcadores, resaltados, notas y recordatorios de lectura se guardan en el almacenamiento privado de la aplicación. El reconocimiento de texto y de globos de los cómics se realiza en el propio dispositivo.",
      ] },
      { heading: "3. Google Drive", paragraphs: [
        "Cuando pegas un enlace de una carpeta de Google Drive, Lumeo accede a Drive directamente mediante la API oficial de Google. Los enlaces públicos pueden leerse con la clave pública de la aplicación; las carpetas privadas piden tu autorización mediante el flujo oficial de Google, que puedes rechazar o cancelar.",
        "La aplicación solo solicita el permiso drive.readonly, usado para listar carpetas, leer metadatos y descargar los archivos y capítulos que elijas. Lumeo no crea, cambia, mueve ni elimina contenido en tu Google Drive. El token de acceso se mantiene solo en memoria durante la sesión y no se envía a servidores de Lumeo.",
        "Los archivos descargados y las portadas se guardan en el almacenamiento privado de la aplicación para la lectura sin conexión. Lumeo no envía tus libros, cómics, portadas ni el contenido de tus lecturas a servidores propios.",
      ] },
      { heading: "4. Lumeo Premium y Google Play", paragraphs: [
        "Premium es una suscripción anual que se renueva automáticamente hasta su cancelación. La vende y la cobra Google Play, según sus condiciones. Lumeo no recibe los datos de tu tarjeta ni de otro medio de pago. El precio y la moneda son los que indica Google Play para tu cuenta.",
        "Para confirmar una compra, la aplicación envía el token de compra y el producto al servidor de Lumeo (funciones y base de datos en Supabase), que comprueba tu inicio de sesión de Firebase Authentication y consulta a Google Play. En el servidor se guardan el token vinculado al identificador de tu cuenta, el producto, el estado y la fecha de caducidad. A Google Play le enviamos un código derivado de tu cuenta, que no revela quién eres, para vincular la compra a la cuenta correcta.",
        "La cancelación se hace en Google Play: Premium sigue activo hasta el final del período pagado. Cuando la suscripción caduca, se reembolsa o se revoca, la cuenta vuelve al plan gratuito. El dispositivo guarda la última respuesta del servidor para funcionar sin conexión.",
      ] },
      { heading: "5. Anuncios y videos premiados", paragraphs: [
        "Cuando los anuncios están activados en la aplicación, Lumeo muestra banners de Google AdMob en la biblioteca, Explorar, las sinopsis y los audiolibros. En los lectores aparecen solo en espacio libre debajo del contenido, sin cubrir páginas ni globos. Los banners aparecen solo en el plan gratuito; Premium no muestra anuncios ni videos premiados, y elimina los límites del plan gratuito.",
        "Los videos premiados son opcionales: desbloquean 2 descargas de libros, cómics o mangas de tus carpetas, la importación de un enlace de Google Drive, 3 capítulos más de audiolibros de tus carpetas (los 3 primeros capítulos son gratuitos) o una importación de archivo del dispositivo (las importaciones alternan entre una con video y una gratuita). Para validar cada video, Google envía al servidor de Lumeo (Supabase) una confirmación firmada, con un código derivado de tu cuenta. En el servidor se guardan tus créditos, los enlaces usados en los últimos 30 días, los capítulos de audiolibros ya desbloqueados y el identificador de la transacción; de los enlaces y capítulos solo guardamos un código calculado a partir de la carpeta o del archivo de Drive, nunca su nombre ni su contenido. De los archivos del dispositivo el servidor solo recibe un identificador aleatorio por importación: el archivo nunca sale del dispositivo. Para permitir la importación gratuita sin internet, el servidor puede guardar una autorización de un solo uso para tu dispositivo.",
        "Google puede tratar el identificador de publicidad de Android, la dirección IP, datos del dispositivo y la interacción con los anuncios, según sus políticas. Donde la ley lo exige, aparece un formulario de consentimiento de Google antes de los anuncios, que puedes revisar en Lumeo Premium, en la opción Privacidad y anuncios, cuando esté disponible. Puedes restablecer o eliminar el identificador de publicidad en los ajustes de Android.",
      ] },
      { heading: "6. Consultas en el lector", paragraphs: [
        "Solo cuando lo pides: la traducción envía el fragmento seleccionado al servicio MyMemory; el significado envía la palabra a Free Dictionary API (dictionaryapi.dev); y la búsqueda abre el texto seleccionado en Google. Estos servicios siguen sus propias políticas. No uses estas opciones con fragmentos que no quieras compartir.",
      ] },
      { heading: "7. Diagnóstico", paragraphs: [
        "Lumeo no añade herramientas propias de análisis de uso ni de informes de fallos. El diagnóstico de los ajustes solo se copia cuando tocas el botón, y solo sale del dispositivo si decides enviarlo.",
      ] },
      { heading: "8. Uso limitado de los datos de Google", paragraphs: [
        "El acceso a los datos de Google Drive sigue la Google API Services User Data Policy, incluidos los requisitos de Limited Use. La información recibida de Drive se usa solo para ofrecer la importación y la reproducción que pediste, y no se vende ni se usa para publicidad.",
      ] },
      { heading: "9. Datos compartidos", paragraphs: [
        "Lumeo no vende datos personales. Los datos descritos aquí los tratan los servicios necesarios para el funcionamiento: Google (Firebase Authentication, Google Drive, Google Play y, cuando los anuncios están activados, AdMob), Supabase (que aloja el servidor y la base de datos de Lumeo) y, cuando pides una consulta, MyMemory y Free Dictionary API. Estos servicios pueden tratar datos fuera de tu país.",
      ] },
      { heading: "10. Conservación y seguridad", paragraphs: [
        "Los archivos y datos locales se guardan en el dispositivo. En el servidor se guardan datos de la cuenta, compras y, cuando se utilizan, créditos y registros de videos premiados. Esta política no fija un plazo de conservación ni promete una eliminación automática. La solicitud de eliminación recibe una referencia; antes de la ejecución definitiva se deben revisar obligaciones legales, derechos de compra y datos de titularidad incierta. La aprobación no es automática. Los registros que se conserven y los identificadores mínimos para impedir la recreación de datos requieren justificación, acceso restringido y una condición de revisión comunicados al titular.",
        "La comunicación usa conexiones seguras. En el servidor, cada cuenta solo puede leer su propio estado de Premium, y la aplicación no puede cambiarlo. Sin embargo, ningún sistema puede garantizar una seguridad absoluta.",
      ] },
      { heading: "11. Tus derechos", paragraphs: [
        "Puedes solicitar acceso, rectificación o eliminación de tus datos, oponerte al tratamiento y retirar tu consentimiento conforme a la ley aplicable. Para eliminar cuenta y datos, usa Ajustes → Eliminar cuenta y datos y vuelve a verificar la misma cuenta de Google. Fuera de la aplicación, visita https://lumeo-livros.vercel.app/excluir-conta#es o envía la solicitud a delima20k@gmail.com; no hace falta reinstalar la aplicación. El soporte verificará la titularidad mediante una confirmación enviada al correo registrado, sin pedir contraseñas ni códigos de acceso de Google.",
        "También puedes revocar el acceso de Lumeo a Google Drive en tu cuenta de Google, cerrar sesión en el menú de la aplicación y borrar los datos locales eliminando libros o desinstalando la aplicación.",
        "Cerrar sesión, revocar el acceso a Google Drive o eliminar los datos locales no elimina la cuenta de Firebase ni los registros de compras del servidor. La eliminación de datos tampoco debe confundirse con la cancelación de la suscripción, que se realiza en Google Play.",
        "Tras confirmar la solicitud en la aplicación, se interrumpe el uso de la cuenta y se eliminan del dispositivo los datos privados identificados como pertenecientes a esa cuenta. La limpieza en otros dispositivos requiere su ejecución y confirmación; no borramos de forma remota dispositivos desconectados. La biblioteca antigua compartida se conserva para revisión sin borrar datos de otras cuentas. No se eliminan archivos originales de Google Drive, archivos externos ni copias de seguridad exportadas. Eliminar la cuenta no cancela automáticamente suscripciones ni genera reembolso. Las compras anteriores y la restauración de compras requieren revisión antes de la eliminación definitiva.",
      ] },
      { heading: "12. Cambios", paragraphs: [
        "Esta política puede actualizarse para reflejar cambios en la aplicación, en los servicios utilizados o en requisitos legales. La fecha de la revisión más reciente se indica en esta página.",
      ] },
      { heading: "13. Contacto", paragraphs: [
        "Nombre público del servicio: Lumeo Android. Correo oficial de contacto, soporte y privacidad: delima20k@gmail.com.",
      ] },
    ],
  },
};
