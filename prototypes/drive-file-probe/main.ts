import { probe } from "./probe";

/* Google's official Picker (web) with the drive.file scope only. The OAuth client id, the browser API
 * key and the project number are typed into the page and kept only in memory. */
declare const google: any; declare const gapi: any;
const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
const out = document.getElementById("out")!;
const log = (text: string) => { out.textContent += `${text}\n\n`; };
const script = (src: string) => new Promise<void>((resolve, reject) => { const tag = document.createElement("script"); tag.src = src; tag.onload = () => resolve(); tag.onerror = () => reject(new Error(src)); document.head.append(tag); });
let token = "";

document.getElementById("connect")!.addEventListener("click", async () => {
  await script("https://accounts.google.com/gsi/client");
  google.accounts.oauth2.initTokenClient({ client_id: $("client").value.trim(), scope: "https://www.googleapis.com/auth/drive.file",
    callback: (reply: { access_token?: string; scope?: string; error?: string }) => {
      if (!reply.access_token) { log(`Autorização recusada: ${reply.error ?? "?"}`); return; }
      token = reply.access_token; log(`Escopo concedido: ${reply.scope}`);
    } }).requestAccessToken();
});

document.getElementById("pick")!.addEventListener("click", async () => {
  if (!token) { log("Conecte primeiro (drive.file)."); return; }
  await script("https://apis.google.com/js/api.js");
  await new Promise<void>(resolve => gapi.load("picker", { callback: resolve }));
  const view = new google.picker.DocsView(google.picker.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(true);
  new google.picker.PickerBuilder().addView(view).enableFeature(google.picker.Feature.MULTISELECT_ENABLED)
    .setOAuthToken(token).setDeveloperKey($("key").value.trim()).setAppId($("app").value.trim())
    .setCallback(async (data: { action: string; docs?: { id: string }[] }) => {
      if (data.action !== google.picker.Action.PICKED) return;
      const ids = (data.docs ?? []).map(doc => doc.id);
      log(`Itens escolhidos: ${ids.length}. Testando o que o token drive.file alcança…`);
      log(JSON.stringify(await probe(ids, token), null, 2));
    }).build().setVisible(true);
});
