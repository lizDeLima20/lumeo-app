/**
 * Copy of the Lumeo Web's own pieces (the bar's "Mais" menu, Premium in the browser). Portuguese (Brazil) is the
 * base; Portugal, English and Spanish carry every key (the types enforce it).
 */
export const WEB_PT = {
  "ui.navigation.more": "Mais",
  "ui.navigation.moreLabel": "Mais opções: Premium, compartilhar, configurações e sair",
  "premium.web.subscribe": "Assinar no app Android",
  "premium.web.how": "A assinatura é feita pelo Google Play, no app Lumeo para Android. Depois, entre aqui com a mesma conta Google: o Premium aparece no site também.",
  "premium.web.refresh": "Atualizar status",
  "premium.web.checking": "Verificando o seu Premium…",
  "premium.web.free": "Sua conta está no plano gratuito.",
  "premium.web.signIn": "Para ver o seu Premium no site, entre com a sua conta Google do Lumeo.",
  "premium.web.signInButton": "Entrar com Google",
  "premium.web.accountSoon": "O login com a conta do Lumeo chega ao site em breve. Por enquanto, o Premium é visto e assinado no app Android.",
  "premium.web.manage": "Gerenciar no Google Play",
  "premium.web.checkFailed": "Não foi possível verificar agora. Tente de novo em alguns minutos.",
  "drive.addLinkButton": "Adicionar link",
  "drive.addWithButton": "Toque em “Adicionar link” e cole o endereço de uma pasta do Google Drive.",
  "drive.error.webKeyRejected": "O Google Drive ainda não aceita este site: falta configurar a chave de acesso do Lumeo Web. Seu link ficou guardado e será lido assim que ela estiver ativa.",
} as const;

export type WebKey = keyof typeof WEB_PT;

export const WEB_PT_PT: Record<WebKey, string> = {
  "ui.navigation.more": "Mais",
  "ui.navigation.moreLabel": "Mais opções: Premium, partilhar, definições e sair",
  "premium.web.subscribe": "Subscrever na app Android",
  "premium.web.how": "A subscrição é feita pelo Google Play, na app Lumeo para Android. Depois, inicie sessão aqui com a mesma conta Google: o Premium aparece também no site.",
  "premium.web.refresh": "Atualizar estado",
  "premium.web.checking": "A verificar o seu Premium…",
  "premium.web.free": "A sua conta está no plano gratuito.",
  "premium.web.signIn": "Para ver o seu Premium no site, inicie sessão com a sua conta Google do Lumeo.",
  "premium.web.signInButton": "Iniciar sessão com Google",
  "premium.web.accountSoon": "O início de sessão com a conta do Lumeo chega ao site em breve. Por agora, o Premium é visto e subscrito na app Android.",
  "premium.web.manage": "Gerir no Google Play",
  "premium.web.checkFailed": "Não foi possível verificar agora. Tente novamente dentro de alguns minutos.",
  "drive.addLinkButton": "Adicionar link",
  "drive.addWithButton": "Toque em “Adicionar link” e cole o endereço de uma pasta do Google Drive.",
  "drive.error.webKeyRejected": "O Google Drive ainda não aceita este site: falta configurar a chave de acesso do Lumeo Web. O seu link ficou guardado e será lido assim que ela estiver ativa.",
};

export const WEB_EN: Record<WebKey, string> = {
  "ui.navigation.more": "More",
  "ui.navigation.moreLabel": "More options: Premium, share, settings and sign out",
  "premium.web.subscribe": "Subscribe in the Android app",
  "premium.web.how": "You subscribe through Google Play, in the Lumeo app for Android. Then sign in here with the same Google account: Premium shows on the website too.",
  "premium.web.refresh": "Refresh status",
  "premium.web.checking": "Checking your Premium…",
  "premium.web.free": "Your account is on the free plan.",
  "premium.web.signIn": "To see your Premium on the website, sign in with your Lumeo Google account.",
  "premium.web.signInButton": "Sign in with Google",
  "premium.web.accountSoon": "Signing in with your Lumeo account is coming to the website soon. For now, Premium is shown and purchased in the Android app.",
  "premium.web.manage": "Manage on Google Play",
  "premium.web.checkFailed": "Could not check right now. Try again in a few minutes.",
  "drive.addLinkButton": "Add link",
  "drive.addWithButton": "Tap “Add link” and paste the address of a Google Drive folder.",
  "drive.error.webKeyRejected": "Google Drive doesn't accept this website yet: the Lumeo Web access key still needs to be set up. Your link was saved and will be read as soon as it is active.",
};

export const WEB_ES: Record<WebKey, string> = {
  "ui.navigation.more": "Más",
  "ui.navigation.moreLabel": "Más opciones: Premium, compartir, ajustes y cerrar sesión",
  "premium.web.subscribe": "Suscribirse en la app de Android",
  "premium.web.how": "La suscripción se hace con Google Play, en la app Lumeo para Android. Después, inicia sesión aquí con la misma cuenta de Google: el Premium también aparece en el sitio.",
  "premium.web.refresh": "Actualizar estado",
  "premium.web.checking": "Verificando tu Premium…",
  "premium.web.free": "Tu cuenta está en el plan gratuito.",
  "premium.web.signIn": "Para ver tu Premium en el sitio, inicia sesión con tu cuenta de Google de Lumeo.",
  "premium.web.signInButton": "Iniciar sesión con Google",
  "premium.web.accountSoon": "El inicio de sesión con tu cuenta de Lumeo llegará pronto al sitio. Por ahora, el Premium se ve y se compra en la app de Android.",
  "premium.web.manage": "Gestionar en Google Play",
  "premium.web.checkFailed": "No se pudo verificar ahora. Inténtalo de nuevo en unos minutos.",
  "drive.addLinkButton": "Añadir enlace",
  "drive.addWithButton": "Toca en “Añadir enlace” y pega la dirección de una carpeta de Google Drive.",
  "drive.error.webKeyRejected": "Google Drive aún no acepta este sitio: falta configurar la clave de acceso de Lumeo Web. Tu enlace quedó guardado y se leerá en cuanto esté activa.",
};
