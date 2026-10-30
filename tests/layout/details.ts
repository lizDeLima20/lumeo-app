// The real book details page (DriveItemDetails) with the hardest content it can get.
import { I18nManager } from "../../src/i18n/I18nManager";
import { DriveItemDetails } from "../../src/views/DriveItemDetails";
import { covers, type CoverKind } from "./fixtures";

const longSynopsis = Array.from({ length: 14 }, (_, i) => `Parágrafo ${i + 1}: uma sinopse muito longa, com palavras compridas como inconstitucionalissimamente e otorrinolaringologista.`).join("\n\n");
export const DETAILS_CASES: Record<string, { title: string; author?: string; eyebrow?: string; synopsis?: string; cover: CoverKind; facts: [string, string][] }> = {
  normal: { title: "O Poder do Hábito", author: "Charles Duhigg", eyebrow: "Autoajuda", synopsis: "Uma sinopse curta.", cover: "tall", facts: [["Formato", "PDF"], ["Tamanho", "2,3 MB"]] },
  longo: { title: "As Crônicas Extraordinariamente Detalhadas de Um Leitor que Nunca Terminava os Livros: Edição Comemorativa Revista e Ampliada com Notas_do_Editor_sem_espacos_Arquivo_Original_Final_v2.pdf", author: "Nome De Autor Muito Comprido Com Vários Sobrenomes Da Silva Pereira", eyebrow: "Ficção científica e fantasia contemporânea brasileira", synopsis: longSynopsis, cover: "huge", facts: [["Formato", "EPUB"], ["Tamanho", "187,4 MB"], ["Edição", "Edição especial de colecionador revisada"], ["Ano", "2024"], ["Arquivo", "um_nome_de_arquivo_enorme_sem_espacos_para_quebrar_layout.epub"]] },
  larga: { title: "Capa deitada (16:9)", author: "Autor", synopsis: longSynopsis, cover: "wide", facts: [["Formato", "PDF"]] },
  estreita: { title: "Capa estreita", cover: "skinny", facts: [] },
  quadrada: { title: "Capa quadrada", synopsis: "Curta.", cover: "square", facts: [["Formato", "CBZ"]] },
};
// ?lang=en-US or ?lang=es shows the screen in that language.
await I18nManager.shared.setLocale((new URLSearchParams(location.search).get("lang") ?? "pt-BR") as "pt-BR").catch(() => undefined);
const item = DETAILS_CASES[new URLSearchParams(location.search).get("case") ?? "normal"]!;
document.documentElement.dataset.theme = "dark";
new DriveItemDetails().show({ kind: "book", title: item.title, author: item.author, eyebrow: item.eyebrow, facts: item.facts, synopsis: item.synopsis, coverUrl: covers[item.cover],
  placeholder: () => document.createElement("div"), downloaded: () => false, current: () => null, watch: () => () => undefined, download: () => undefined, open: () => undefined });
(window as unknown as { layoutReady: boolean }).layoutReady = true;
