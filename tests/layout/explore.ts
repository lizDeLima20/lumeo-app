// The real Explorar view, with a simulated Google Drive answering at the fetch level.
import { AppState } from "../../src/core/AppState";
import { IndexedDbService } from "../../src/services/IndexedDbService";
import { ExternalLibraryStorage } from "../../src/external/ExternalLibraryStorage";
import { GoogleDriveLibraryRepository } from "../../src/external/GoogleDriveLibraryRepository";
import { GoogleDriveLibraryService } from "../../src/external/GoogleDriveLibraryService";
import { PersonalDriveLibraryView } from "../../src/views/PersonalDriveLibraryView";
import { I18nManager } from "../../src/i18n/I18nManager";
import { covers } from "./fixtures";

const params = new URLSearchParams(location.search);
const sourceCount = Number(params.get("sources") ?? 2);
const longNames = params.get("long") === "1";
// Catalog folders keep their books as books/bk_<64 hex>.epub: a name with no place to break.
const idNames = params.get("bk") === "1";
const bookName = (s: number, g: number, b: number): string => idNames ? `bk_${(String(s) + g + b).padEnd(4, "0")}${"5c8e2a9f".repeat(8).slice(4)}.epub`
  : longNames ? `Livro_${s}${g}${b}_Titulo_Muito_Longo_Sem_Espacos_Para_Testar_Quebra_Final_Revisado.pdf` : `Livro ${s}${g}${b}.pdf`;
const coverKinds = ["tall", "wide", "square", "huge", "skinny"] as const;
// Folder ids: root folders R0..Rn, each with 2 genre subfolders and books.
const folders = new Map<string, { name: string; children: Array<{ id: string; name: string; mimeType: string; size?: string; thumbnailLink?: string }> }>();
for (let s = 0; s < sourceCount; s++) {
  const root = `R${s}`;
  const genres = [0, 1].map(g => `G${s}${g}`);
  folders.set(root, { name: longNames ? `Biblioteca Pessoal Número ${s + 1} com um Nome de Pasta Muito Comprido Mesmo` : `Fonte ${s + 1}`, children: genres.map((id, g) => ({ id, name: longNames ? `Gênero_com_nome_enorme_sem_espacos_${s}${g}` : ["Autoajuda", "Romance"][g]!, mimeType: "application/vnd.google-apps.folder" })) });
  genres.forEach((id, g) => folders.set(id, { name: id, children: Array.from({ length: 9 }, (_, b) => ({ id: `F${s}${g}${b}`, name: bookName(s, g, b), mimeType: idNames ? "application/epub+zip" : "application/pdf", size: "1048576", thumbnailLink: covers[coverKinds[(s + g + b) % coverKinds.length]] })) }));
}
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
const fakeFetch: typeof fetch = async (input) => {
  const url = new URL(String(input));
  const path = url.pathname.replace("/drive/v3/", "");
  if (path === "files") {
    const q = url.searchParams.get("q") ?? ""; const parent = /'([^']+)' in parents/.exec(q)?.[1] ?? "";
    if (/name = /.test(q)) return json({ files: [] });
    return json({ files: folders.get(parent)?.children ?? [] });
  }
  const id = decodeURIComponent(path.replace("files/", ""));
  if (folders.has(id)) return json({ id, name: folders.get(id)!.name, mimeType: "application/vnd.google-apps.folder" });
  return json({ id, name: `${id}.pdf`, mimeType: "application/pdf" });
};

await I18nManager.shared.initialize().catch(() => undefined);
// ?lang=en-US or ?lang=es shows the screen in that language.
await I18nManager.shared.setLocale((new URLSearchParams(location.search).get("lang") ?? "pt-BR") as "pt-BR").catch(() => undefined);

const database = new IndexedDbService(`harness-${sourceCount}-${longNames ? "long" : "short"}-${Date.now()}`);
const repository = new GoogleDriveLibraryRepository(new ExternalLibraryStorage(database), "personal");
for (let s = 0; s < sourceCount; s++) await repository.saveLink(`https://drive.google.com/drive/folders/R${s}`, "book", folders.get(`R${s}`)!.name);
const drive = new GoogleDriveLibraryService("", fakeFetch, "fake-key", async () => null);
// A download that stays in progress, as in the moment the video shows.
const importer = { importListedFile: () => new Promise(() => undefined) };
const view = new PersonalDriveLibraryView(new AppState(), repository, drive, importer as never, () => undefined, () => undefined, async () => undefined, params.get("add") === "1");
document.documentElement.dataset.theme = "dark";
view.mount(document.getElementById("app")!);
(window as unknown as { layoutReady: boolean }).harnessReady = true;
