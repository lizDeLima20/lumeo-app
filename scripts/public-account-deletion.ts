/** Static, no-login request channel. No Firebase credentials or account identifiers in URLs. */
export function renderPublicAccountDeletion(): string {
  const subject = encodeURIComponent("Lumeo Android — Solicitação de exclusão de conta e dados");
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Excluir conta e dados — Lumeo Android</title><meta name="robots" content="index,follow">
<style>body{font:1rem/1.7 system-ui,sans-serif;background:#f7f6fb;color:#292335;margin:0}main{max-width:48rem;margin:auto;padding:1.5rem}h1,h2{color:#35204f;line-height:1.3}a{color:#533294;overflow-wrap:anywhere}a:focus-visible{outline:3px solid #9d71d1;outline-offset:4px}.request{display:inline-block;padding:.8rem 1rem;border:2px solid #533294;border-radius:.5rem}li{margin-block:.6rem}</style></head>
<body><main><a href="/privacy">Política de Privacidade</a><h1>Lumeo Android — Excluir conta e dados</h1>
<p>Solicite a exclusão da sua conta e dos dados associados mesmo que tenha desinstalado o aplicativo. Não é necessário reinstalar nem entrar no site para iniciar o pedido.</p>
<section id="solicitar-exclusao"><h2>Como solicitar</h2><p><a class="request" href="mailto:delima20k@gmail.com?subject=${subject}">Solicitar exclusão por e-mail</a></p>
<p>Contato oficial: <a href="mailto:delima20k@gmail.com">delima20k@gmail.com</a>. Se o botão não abrir seu aplicativo de e-mail, envie a mensagem diretamente para esse endereço.</p>
<ol><li>Informe o e-mail da conta Google usada no Lumeo Android e escreva que deseja excluir a conta e os dados associados.</li>
<li>Antes de executar a exclusão, o suporte verificará a titularidade por uma confirmação enviada ao endereço registrado da conta. Apenas conhecer um e-mail ou enviar uma mensagem não autoriza apagar dados. Nunca envie senha, código de login do Google ou dados de cartão.</li>
<li>O pedido passará pela revisão de compras, obrigações legais e dados sem titularidade definida. O suporte informará o andamento, o que será excluído e qualquer exceção justificada antes da execução definitiva.</li></ol></section>
<h2>O que será tratado</h2><p>Conta Firebase Authentication, registros associados no Firestore, biblioteca, histórico e arquivos privados identificados como pertencentes à conta. A limpeza em um aparelho exige que ele execute o aplicativo; não prometemos apagar remotamente dados de aparelhos desconectados.</p>
<p>A biblioteca antiga compartilhada entre contas no aparelho não será apagada nem atribuída automaticamente a uma pessoa. Esses dados exigem revisão. Os arquivos originais no Google Drive e os arquivos externos e backups exportados pelo usuário não serão apagados.</p>
<h2>Assinaturas, compras e exceções</h2><p><strong>Excluir a conta não cancela automaticamente assinaturas Google Play nem gera reembolso.</strong> <a href="https://play.google.com/store/account/subscriptions?sku=lumeo_premium&amp;package=com.lumeo.reader" rel="noopener noreferrer">Gerencie sua assinatura no Google Play</a>. O cancelamento da assinatura é separado do pedido de exclusão.</p>
<p>Compras antigas Hotmart e direitos de restauração serão avaliados antes da exclusão definitiva para evitar perda indevida de direitos. Registros sujeitos a obrigação legal não serão eliminados sem essa avaliação. As exceções, a justificativa e a condição de revisão deverão ser informadas; não há prazo de retenção genérico definido nesta página.</p>
<p>No aplicativo, a solicitação também está disponível em Configurações → Excluir conta e dados, com nova confirmação da mesma conta Google.</p>
<footer><p>Nome público: Lumeo Android. Suporte e privacidade: delima20k@gmail.com.</p></footer></main></body></html>\n`;
}
