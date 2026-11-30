import { unzipSync } from "fflate";

/** Why the automation flagged something: a code, how serious, and where (never the content itself). */
export interface Finding { code: string; severity: "block" | "attention" | "info"; where?: string }
export interface Inspection { format: "pdf" | "epub" | "cbz" | "cbr" | "unknown"; findings: Finding[]; texts: { where: string; text: string }[]; images: number; complete: boolean }

/** The same limits the comic reader enforces (src/reader/comic/ComicArchiveSource.ts), plus a ratio check. */
export const LIMITS = { maxBytes: 300 * 1024 * 1024, maxEntries: 3000, maxExpanded: 1024 * 1024 * 1024, maxEntry: 50 * 1024 * 1024, maxRatio: 120 } as const;

const latin1 = (bytes: Uint8Array, start = 0, end = bytes.length): string => {
  let out = ""; for (let index = start; index < end; index += 0x8000) out += String.fromCharCode(...bytes.subarray(index, Math.min(end, index + 0x8000))); return out;
};

/**
 * Looks at a work's file as hostile: what it really is (its first bytes, not its name), its size,
 * its archive structure (zip bombs, too many entries, paths that climb out, archives inside), active
 * content in PDFs (scripts, launch actions, embedded files, encryption) and in EPUBs (scripts, event
 * handlers, remote resources), and pulls out the text there is to read. Nothing is kept.
 */
export class FileInspector {
  public inspect(bytes: Uint8Array): Inspection {
    if (bytes.length > LIMITS.maxBytes) return { format: "unknown", findings: [{ code: "file.too_large", severity: "block" }], texts: [], images: 0, complete: false };
    const head = latin1(bytes, 0, Math.min(1024, bytes.length));
    if (head.includes("%PDF-")) return this.pdf(bytes);
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return this.zip(bytes);
    if (head.startsWith("Rar!\x1a\x07")) return { format: "cbr", findings: [{ code: "file.rar_not_inspected", severity: "attention" }], texts: [], images: 0, complete: false };
    return { format: "unknown", findings: [{ code: "file.unknown_type", severity: "block" }], texts: [], images: 0, complete: false };
  }

  private pdf(bytes: Uint8Array): Inspection {
    const raw = latin1(bytes), findings: Finding[] = [];
    // Active content a reader could run, or that hides what the file really holds.
    const active: Array<[RegExp, string]> = [[/\/JavaScript\b|\/JS\s*[(<]/, "pdf.javascript"], [/\/Launch\b/, "pdf.launch_action"], [/\/EmbeddedFiles?\b/, "pdf.embedded_file"],
      [/\/RichMedia\b/, "pdf.rich_media"], [/\/XFA\b/, "pdf.xfa_form"]];
    for (const [pattern, code] of active) if (pattern.test(raw)) findings.push({ code, severity: "block" });
    if (/\/OpenAction\b/.test(raw) && /\/S\s*\/(JavaScript|Launch|URI|SubmitForm)\b/.test(raw)) findings.push({ code: "pdf.open_action", severity: "block" });
    const encrypted = /\/Encrypt\b/.test(raw);
    if (encrypted) findings.push({ code: "pdf.encrypted", severity: "attention" });
    // Plain text drawn with Tj/TJ in uncompressed streams (compressed text is read by the full extractor, later).
    const texts = [...raw.matchAll(/\(((?:\\.|[^\\)]){2,})\)\s*Tj/g)].map(match => match[1]!.replace(/\\(.)/g, "$1")).join(" ").trim();
    return { format: "pdf", findings, texts: texts ? [{ where: "pdf", text: texts }] : [], images: (raw.match(/\/Subtype\s*\/Image/g) ?? []).length, complete: !encrypted };
  }

  private zip(bytes: Uint8Array): Inspection {
    const findings: Finding[] = [], entries: { name: string; size: number; original: number }[] = [];
    let total = 0, tooMany = false;
    try {
      // The filter sees every entry's declared sizes before anything is inflated: nothing is expanded here.
      unzipSync(bytes, { filter: file => { entries.push({ name: file.name, size: file.size, original: file.originalSize }); total += file.originalSize; if (entries.length > LIMITS.maxEntries) tooMany = true; return false; } });
    } catch { return { format: "unknown", findings: [{ code: "archive.damaged", severity: "block" }], texts: [], images: 0, complete: false }; }
    if (tooMany) findings.push({ code: "archive.too_many_entries", severity: "block" });
    if (total > LIMITS.maxExpanded) findings.push({ code: "archive.expands_too_much", severity: "block" });
    for (const entry of entries) {
      if (entry.name.startsWith("/") || entry.name.includes("..") || /^[a-z]:/i.test(entry.name) || entry.name.includes("\\")) findings.push({ code: "archive.unsafe_path", severity: "block", where: entry.name.slice(0, 120) });
      if (entry.original > LIMITS.maxEntry) findings.push({ code: "archive.entry_too_large", severity: "block", where: entry.name.slice(0, 120) });
      if (entry.size > 0 && entry.original / entry.size > LIMITS.maxRatio && entry.original > 1024 * 1024) findings.push({ code: "archive.zip_bomb", severity: "block", where: entry.name.slice(0, 120) });
      if (/\.(zip|rar|7z|cbz|cbr|epub|exe|apk|dll|bat|sh|js|jar|msi)$/i.test(entry.name)) findings.push({ code: "archive.nested_or_executable", severity: "block", where: entry.name.slice(0, 120) });
    }
    if (findings.some(finding => finding.severity === "block")) return { format: "unknown", findings: dedupe(findings), texts: [], images: 0, complete: false };
    const isEpub = entries.some(entry => entry.name === "mimetype") && entries.some(entry => entry.name === "META-INF/container.xml");
    const images = entries.filter(entry => /\.(jpe?g|png|webp|gif)$/i.test(entry.name)).length;
    if (!isEpub) {
      const others = entries.filter(entry => !/\.(jpe?g|png|webp|gif|xml|txt)$/i.test(entry.name) && !entry.name.endsWith("/"));
      if (others.length) findings.push({ code: "cbz.unexpected_entries", severity: "attention", where: others.slice(0, 3).map(entry => entry.name).join(", ").slice(0, 120) });
      if (images === 0) findings.push({ code: "cbz.no_pages", severity: "block" });
      return { format: "cbz", findings: dedupe(findings), texts: [], images, complete: images > 0 };
    }
    // EPUB: inflate only the (X)HTML, within the limits already checked.
    const files = unzipSync(bytes, { filter: file => /\.(x?html?|xml|opf|ncx|css|svg)$/i.test(file.name) && file.originalSize <= 4 * 1024 * 1024 });
    const texts: { where: string; text: string }[] = [];
    for (const [name, data] of Object.entries(files)) {
      const source = new TextDecoder().decode(data);
      if (/<script\b/i.test(source)) findings.push({ code: "epub.script", severity: "block", where: name.slice(0, 120) });
      if (/\son[a-z]+\s*=/i.test(source)) findings.push({ code: "epub.event_handler", severity: "block", where: name.slice(0, 120) });
      if (/javascript:/i.test(source)) findings.push({ code: "epub.javascript_url", severity: "block", where: name.slice(0, 120) });
      if (/<(iframe|object|embed)\b/i.test(source)) findings.push({ code: "epub.embedded_content", severity: "block", where: name.slice(0, 120) });
      if (/\b(src|href)\s*=\s*["']https?:\/\//i.test(source) && /\.(x?html?|css|svg)$/i.test(name)) findings.push({ code: "epub.remote_resource", severity: "attention", where: name.slice(0, 120) });
      if (/\.x?html?$/i.test(name)) {
        const text = source.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
        if (text) texts.push({ where: name.slice(0, 120), text });
      }
    }
    return { format: "epub", findings: dedupe(findings), texts, images, complete: true };
  }
}

function dedupe(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings.filter(finding => { const key = `${finding.code}|${finding.where ?? ""}`; if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, 50);
}
