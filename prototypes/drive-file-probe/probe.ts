/**
 * PROTOTYPE (docs/GOOGLE_OAUTH_VERIFICATION.md): what a drive.file token reaches after the person picks
 * folders or files in Google's Picker. The same rules as the Android probe (DriveProbeWalker.java):
 * folders and subfolders, books, comics and audiobooks counted, the first bytes of a few of each read.
 * Only counts and HTTP statuses come out: no names, ids or contents.
 */
export const API = "https://www.googleapis.com/drive/v3/files";
export const FOLDER = "application/vnd.google-apps.folder";
export type Kind = "livro" | "hq" | "audiolivro" | "outro";

export interface ProbeReport {
  pickedFolders: number; pickedFiles: number; folders: number; files: number; maxDepth: number;
  deniedLists: number; deniedItems: number; readable: number; unreadable: number; truncated: boolean;
  kinds: Partial<Record<Kind, number>>; readableByKind: Partial<Record<Kind, number>>; statuses: Record<string, number>;
}

export function kind(name: string, mime: string | null): Kind {
  const extension = name.toLowerCase().includes(".") ? name.toLowerCase().slice(name.lastIndexOf(".") + 1) : "";
  if (["epub", "pdf", "mobi", "txt"].includes(extension)) return "livro";
  if (["cbz", "cbr", "cb7", "cbt"].includes(extension)) return "hq";
  if (["mp3", "m4a", "m4b", "aac", "ogg", "opus", "flac", "wav"].includes(extension)) return "audiolivro";
  if (!mime) return "outro";
  if (mime.startsWith("audio/")) return "audiolivro";
  if (mime === "application/epub+zip" || mime === "application/pdf") return "livro";
  if (mime.includes("comicbook") || mime === "application/x-cbr") return "hq";
  return "outro";
}

const SAFE_ID = /^[A-Za-z0-9_-]{10,200}$/;

export async function probe(picked: readonly string[], token: string, fetcher: typeof fetch = fetch, limits = { items: 5_000, depth: 20, samples: 3 }): Promise<ProbeReport> {
  const report: ProbeReport = { pickedFolders: 0, pickedFiles: 0, folders: 0, files: 0, maxDepth: 0, deniedLists: 0, deniedItems: 0, readable: 0, unreadable: 0, truncated: false, kinds: {}, readableByKind: {}, statuses: {} };
  const get = async (url: string, range?: string) => {
    const response = await fetcher(url, { headers: { Authorization: `Bearer ${token}`, ...(range ? { Range: range } : {}) } });
    report.statuses[String(response.status)] = (report.statuses[String(response.status)] ?? 0) + 1;
    return response;
  };
  const file = async (id: string, name: string, mime: string | null) => {
    report.files++;
    const value = kind(name, mime);
    report.kinds[value] = (report.kinds[value] ?? 0) + 1;
    if (value === "outro" || (report.readableByKind[value] ?? 0) >= limits.samples) return;
    const content = await get(`${API}/${id}?alt=media&supportsAllDrives=true`, "bytes=0-63");
    const bytes = content.ok ? (await content.arrayBuffer()).byteLength : 0;
    if (bytes > 0) { report.readable++; report.readableByKind[value] = (report.readableByKind[value] ?? 0) + 1; } else report.unreadable++;
  };
  const folder = async (id: string, depth: number): Promise<void> => {
    report.folders++; report.maxDepth = Math.max(report.maxDepth, depth);
    const children: { id: string; name: string; mimeType: string }[] = [];
    let page: string | undefined;
    do {
      const params = new URLSearchParams({ q: `'${id}' in parents and trashed=false`, fields: "nextPageToken,files(id,name,mimeType)", pageSize: "200", supportsAllDrives: "true", includeItemsFromAllDrives: "true", ...(page ? { pageToken: page } : {}) });
      const response = await get(`${API}?${params}`);
      if (!response.ok) { report.deniedLists++; return; }
      const value = await response.json() as { nextPageToken?: string; files?: { id: string; name: string; mimeType: string }[] };
      children.push(...(value.files ?? []).filter(item => SAFE_ID.test(item.id)));
      page = value.nextPageToken || undefined;
    } while (page && report.files + children.length < limits.items);
    for (const child of children) {
      if (report.files + report.folders >= limits.items) { report.truncated = true; return; }
      if (child.mimeType === FOLDER) { if (depth < limits.depth) await folder(child.id, depth + 1); else report.truncated = true; }
      else await file(child.id, child.name, child.mimeType);
    }
  };
  for (const id of picked) {
    if (!SAFE_ID.test(id)) continue;
    const meta = await get(`${API}/${id}?fields=id,mimeType,name&supportsAllDrives=true`);
    if (!meta.ok) { report.deniedItems++; continue; }
    const value = await meta.json() as { mimeType?: string; name?: string };
    if (value.mimeType === FOLDER) { report.pickedFolders++; await folder(id, 1); }
    else { report.pickedFiles++; await file(id, value.name ?? "", value.mimeType ?? null); }
  }
  return report;
}
