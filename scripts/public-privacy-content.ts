import type { PrivacyPolicy } from "../src/i18n/PrivacyPolicyContent";

/** Web-only snapshot based on the reviewed Android policy. No runtime app dependency:
 * unapproved local account-deletion work must not become a public service promise. */
export const PUBLIC_ANDROID_PRIVACY: PrivacyPolicy = {
  title: "Política de Privacidade — Lumeo Android",
  updated: "Revisão preparada: 31 de outubro de 2026.",
  intro: "O Lumeo Android é uma biblioteca pessoal: seus livros, HQs, audiolivros e preferências ficam no dispositivo. Esta política explica o tratamento relacionado à conta, ao Google Drive, às compras do Premium, aos anúncios do plano gratuito e às consultas que você pede no leitor.",
  sections: [
    { heading: "1. Conta e entrada", paragraphs: [
      "Para usar o Lumeo no Android é preciso entrar com uma conta Google, pelo Firebase Authentication (serviço do Google). Nesse processo são tratados o identificador da conta, o e-mail, o nome e a foto do perfil. O nome e a foto aparecem no menu do aplicativo.",
    ] },
    { heading: "2. Biblioteca e arquivos locais", paragraphs: [
      "Você escolhe arquivos PDF, EPUB, CBR, CBZ e MP3 pelo seletor de arquivos do Android, que dá ao aplicativo acesso aos itens escolhidos. O Lumeo não pede acesso contínuo a todos os arquivos do aparelho.",
      "Os livros, capas, organização por gênero, progresso, preferências, marcadores, destaques, anotações e lembretes de leitura ficam no armazenamento privado do aplicativo. O reconhecimento de texto e de balões das HQs é feito no próprio dispositivo.",
    ] },
    { heading: "3. Google Drive", paragraphs: [
      "Quando você cola um link de uma pasta do Google Drive, o Lumeo acessa o Drive diretamente pela API oficial do Google. Links públicos podem ser lidos com a chave pública do aplicativo; pastas privadas pedem sua autorização pelo fluxo oficial do Google, que pode ser recusada ou cancelada.",
      "O aplicativo pede o escopo drive.readonly, usado para listar pastas, ler metadados e baixar os arquivos e capítulos que você escolher. O Lumeo não cria, altera, move ou exclui conteúdo no seu Google Drive. O token de acesso fica em memória durante a sessão e não é enviado a servidores do Lumeo.",
      "Os arquivos baixados e as capas ficam no armazenamento privado do aplicativo para leitura offline. O Lumeo não envia seus livros, HQs, capas ou o conteúdo das suas leituras a servidores próprios.",
    ] },
    { heading: "4. Lumeo Premium e Google Play", paragraphs: [
      "A assinatura Premium é anual, com renovação automática até o cancelamento, e é vendida e cobrada pelo Google Play, de acordo com os termos dele. O Lumeo não recebe os dados do seu cartão ou de outro meio de pagamento. O preço e a moeda são os informados pelo Google Play para a sua conta.",
      "Para confirmar uma compra, o aplicativo envia o token da compra e o produto ao servidor do Lumeo (funções e banco de dados no Supabase), que confere o seu login do Firebase Authentication e consulta o Google Play. No servidor ficam o token vinculado ao identificador da sua conta, o produto, o estado e a data de validade. Ao Google Play é enviado um identificador derivado da sua conta para associar a compra. Esse identificador é pseudonimizado: não contém diretamente seu nome ou e-mail, mas não é tratado como dado anônimo.",
      "O cancelamento é feito no Google Play: o Premium continua até o fim do período pago. Quando a assinatura expira, é reembolsada ou revogada, a conta volta ao plano gratuito. O dispositivo guarda a última resposta do servidor para funcionar sem conexão.",
    ] },
    { heading: "5. Compras anteriores pela Hotmart", paragraphs: [
      "Compras anteriores pela Hotmart são verificadas para reconhecer o acesso Premium correspondente. A Hotmart nos avisa da compra, e guardamos no servidor do Lumeo (Supabase) um hash do e-mail do comprador, o produto, o pedido e o estado da compra. Esse código é comparado com o e-mail verificado da conta que entra no aplicativo. O hash é um identificador pseudonimizado, não uma garantia de anonimato. O tratamento feito pela própria Hotmart segue a política dela.",
    ] },
    { heading: "6. Anúncios no plano gratuito", paragraphs: [
      "Quando os anúncios estão ativados no aplicativo, o Lumeo mostra banners do Google AdMob em áreas de navegação e leitura. Nos leitores, aparecem em espaço livre abaixo do conteúdo, sem cobrir páginas ou balões. Os banners aparecem no plano gratuito e no Premium; o Premium dispensa os vídeos premiados e os limites do plano gratuito.",
      "Quando vídeos premiados estão habilitados, são opcionais e liberam 2 downloads de livros, HQs ou mangás das suas pastas, a importação de um link do Google Drive, mais 3 capítulos de audiolivros das suas pastas (os 3 primeiros capítulos são grátis) ou uma importação de arquivo do aparelho (as importações alternam entre uma com vídeo e uma grátis). Para validar cada vídeo, o Google envia ao servidor do Lumeo (Supabase) uma confirmação assinada, com um código derivado da sua conta. No servidor ficam os créditos, os links usados nos últimos 30 dias, os capítulos de audiolivros já liberados e os identificadores de transações de recompensa; de links e capítulos guardamos só um código calculado a partir da pasta ou do arquivo do Drive. Dos arquivos do aparelho o servidor recebe apenas um identificador aleatório por importação, e pode guardar uma autorização de uso único para a importação gratuita sem internet; o arquivo nunca sai do dispositivo.",
      "O Google pode tratar o identificador de publicidade do Android, o endereço IP, dados do dispositivo e a interação com os anúncios, conforme as políticas dele. Nas regiões em que a lei exige, um formulário de consentimento do Google aparece antes dos anúncios. A opção Privacidade e anúncios, em Lumeo Premium, permite rever as escolhas quando disponibilizada pelo serviço. O identificador de publicidade pode ser redefinido ou excluído nas configurações do Android.",
    ] },
    { heading: "7. Consultas no leitor", paragraphs: [
      "Somente quando você pede: a tradução envia o trecho selecionado ao serviço MyMemory; o significado envia a palavra ao Free Dictionary API (dictionaryapi.dev); e a pesquisa abre o texto selecionado no Google. Esses serviços seguem as próprias políticas. Não use essas opções em trechos que não queira compartilhar.",
    ] },
    { heading: "8. Diagnóstico", paragraphs: [
      "O Lumeo não adiciona ferramentas próprias de análise de uso ou de relatórios de falhas. O diagnóstico das configurações só é copiado quando você toca no botão, e só sai do aparelho se você decidir enviá-lo.",
    ] },
    { heading: "9. Uso limitado dos dados Google", paragraphs: [
      "O acesso aos dados do Google Drive segue a Google API Services User Data Policy, incluindo os requisitos de Limited Use. As informações recebidas do Drive são usadas para fornecer a importação e a reprodução que você pediu, e não são vendidas nem usadas para publicidade.",
    ] },
    { heading: "10. Compartilhamento", paragraphs: [
      "O Lumeo não vende dados pessoais. Os dados descritos aqui são tratados pelos serviços necessários ao funcionamento: Google (Firebase, Google Drive, Google Play e AdMob), Hotmart e, quando você pede uma consulta, MyMemory e Free Dictionary API. Esses serviços podem tratar dados fora do seu país.",
    ] },
    { heading: "11. Conservação e segurança", paragraphs: [
      "Os arquivos e dados locais são mantidos no dispositivo. No servidor, são mantidos dados de conta, compras e, quando utilizados, créditos e registros de vídeos premiados. Os prazos específicos de retenção, as exceções legais e o tratamento de eventuais cópias de segurança ainda precisam ser definidos e confirmados pelo responsável. Esta revisão não estabelece prazo genérico nem promete eliminação automática.",
      "A comunicação usa conexões seguras. No servidor, cada conta pode ler o próprio estado do Premium, e o aplicativo não pode conceder esse acesso por conta própria. Nenhum sistema, contudo, pode garantir segurança absoluta.",
    ] },
    { heading: "12. Direitos e solicitações de privacidade", paragraphs: [
      "Você pode encaminhar solicitações de acesso, correção ou exclusão de dados, oposição ao tratamento e retirada de consentimento, conforme a legislação aplicável, ao contato oficial delima20k@gmail.com. Esse e-mail é o canal de contato e suporte; sua inclusão nesta política não comprova que um procedimento de exclusão já esteja implementado ou operacional. O procedimento de atendimento, de verificação de titularidade e de exclusão precisa ser definido e validado pelo responsável. Não envie senhas, códigos de login do Google ou dados de cartão.",
      "Você pode revogar o acesso do Lumeo ao Google Drive nas permissões da sua Conta Google. Sair da conta ou remover dados locais não equivale a excluir a conta no Firebase nem os registros de compras no servidor. Os arquivos originais no Google Drive não são apagados por essas ações do Lumeo.",
      "Excluir dados ou solicitar exclusão de conta não cancela automaticamente uma assinatura nem gera reembolso. O gerenciamento de assinaturas é feito no Google Play. Eventuais registros sujeitos a obrigações legais precisam ser avaliados antes de sua eliminação, sem presumir retenção ilimitada.",
    ] },
    { heading: "13. Alterações", paragraphs: [
      "Esta política poderá ser atualizada para refletir mudanças no aplicativo, nos serviços utilizados ou em requisitos legais. A data de revisão é indicada nesta página.",
    ] },
    { heading: "14. Contato", paragraphs: [
      "Nome público do serviço: Lumeo Android. E-mail oficial de contato, suporte e privacidade: delima20k@gmail.com. A identificação jurídica do responsável pelo tratamento de dados ainda precisa ser confirmada. O nome público não é apresentado como nome jurídico.",
    ] },
  ],
};
