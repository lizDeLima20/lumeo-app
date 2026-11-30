/** A Google Drive v3 stand-in for tests: the calls AuthorDriveWorkspace makes, with the same answers. */
export interface FakeFile { id: string; name: string; mimeType: string; parents: string[]; appProperties: Record<string, string>; createdTime: string; bytes: Uint8Array | null; version: number; trashed: boolean; shared: boolean }

export class FakeDrive {
  public readonly files = new Map<string, FakeFile>();
  public readonly calls: string[] = [];
  public quota: { limit: number | null; usage: number } = { limit: 15 * 1024 ** 3, usage: 0 };
  public user = { emailAddress: "autor@gmail.com", permissionId: "perm-1" };
  /** Answers to force for the next requests (status, reason), in order. */
  public failures: Array<{ status: number; reason: string }> = [];
  public validTokens = new Set(["token-1"]);
  private sequence = 0;
  private sessions = new Map<string, { create: Partial<FakeFile> | null; replace: string | null; meta: Record<string, unknown> }>();

  public seed(file: Partial<FakeFile> & { name: string; mimeType: string }): FakeFile {
    const value: FakeFile = { id: `f${++this.sequence}`, parents: [], appProperties: {}, createdTime: new Date(2026, 0, this.sequence).toISOString(), bytes: null, version: 1, trashed: false, shared: false, ...file };
    this.files.set(value.id, value); return value;
  }

  private static md5ish(bytes: Uint8Array | null): string | undefined { return bytes ? `md5-${bytes.length}-${bytes.reduce((sum, value) => (sum * 31 + value) >>> 0, 7)}` : undefined; }

  /** Only the query forms the workspace uses. */
  private matches(file: FakeFile, q: string): boolean {
    // " and " joins clauses, except inside the braces of an appProperties clause.
    const clauses: string[] = []; let depth = 0, current = "";
    for (const part of q.split(/( and )/)) {
      if (part === " and " && depth === 0) { clauses.push(current); current = ""; continue; }
      current += part; depth += (part.match(/\{/g) ?? []).length - (part.match(/\}/g) ?? []).length;
    }
    clauses.push(current);
    return clauses.every(clause => {
      clause = clause.trim();
      let match: RegExpExecArray | null;
      if (clause === "trashed=false") return !file.trashed;
      if ((match = /^appProperties has \{ key='([^']+)' and value='([^']*)' \}$/.exec(clause))) return file.appProperties[match[1]!] === match[2];
      if ((match = /^'([^']+)' in parents$/.exec(clause))) return file.parents.includes(match[1]!);
      if ((match = /^name='([^']*)'$/.exec(clause))) return file.name === match[1];
      if ((match = /^mimeType='([^']*)'$/.exec(clause))) return file.mimeType === match[1];
      throw new Error(`unsupported clause: ${clause}`);
    });
  }

  public fetch: typeof fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input), method = init.method ?? "GET", path = url.pathname;
    this.calls.push(`${method} ${path}`);
    const token = ((init.headers as Record<string, string>)?.authorization ?? "").replace("Bearer ", "");
    if (!url.hostname.startsWith("upload-session") && !this.validTokens.has(token)) return this.error(401, "authError");
    const failure = this.failures.shift();
    if (failure) return this.error(failure.status, failure.reason);
    const json = (value: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status: 200, headers });
    if (path === "/drive/v3/about") return json({ user: this.user, storageQuota: { ...(this.quota.limit !== null ? { limit: String(this.quota.limit) } : {}), usage: String(this.quota.usage) } });
    if (path === "/drive/v3/files" && method === "GET") {
      const q = url.searchParams.get("q") ?? "";
      const found = [...this.files.values()].filter(file => this.matches(file, q)).sort((a, b) => a.createdTime.localeCompare(b.createdTime));
      // Pages like Drive: pageSize (default 100) and an opaque nextPageToken.
      const size = Number(url.searchParams.get("pageSize") ?? 100), start = Number(url.searchParams.get("pageToken") ?? 0), page = found.slice(start, start + size);
      return json({ files: page.map(file => ({ id: file.id, name: file.name, createdTime: file.createdTime, version: String(file.version), parents: file.parents, appProperties: file.appProperties })),
        ...(start + size < found.length ? { nextPageToken: String(start + size) } : {}) });
    }
    if (path === "/drive/v3/files" && method === "POST") {
      const body = JSON.parse(String(init.body)) as Partial<FakeFile>;
      return json({ id: this.seed({ name: body.name!, mimeType: body.mimeType!, parents: body.parents ?? [], appProperties: body.appProperties ?? {} }).id });
    }
    let match: RegExpExecArray | null;
    if ((match = /^\/drive\/v3\/files\/([^/]+)\/permissions$/.exec(path))) { const file = this.files.get(match[1]!); if (!file) return this.error(404, "notFound"); file.shared = true; return json({ id: "anyoneWithLink" }); }
    if ((match = /^\/drive\/v3\/files\/([^/]+)$/.exec(path))) {
      const file = this.files.get(match[1]!);
      if (!file) return this.error(404, "notFound");
      if (method === "PATCH") { const body = JSON.parse(String(init.body)) as Partial<FakeFile>; Object.assign(file, { ...(body.name ? { name: body.name } : {}), ...(typeof body.trashed === "boolean" ? { trashed: body.trashed } : {}), appProperties: { ...file.appProperties, ...(body.appProperties ?? {}) } }); return json({ id: file.id }); }
      if (url.searchParams.get("alt") === "media") return file.bytes ? new Response(file.bytes as BodyInit, { status: 200 }) : this.error(404, "notFound");
      return json({ md5Checksum: FakeDrive.md5ish(file.bytes), version: String(file.version), size: String(file.bytes?.length ?? 0), appProperties: file.appProperties });
    }
    if (path === "/upload/drive/v3/files" || /^\/upload\/drive\/v3\/files\/[^/]+$/.test(path)) {
      const replace = path.split("/")[5] ?? null;
      if (replace && !this.files.has(replace)) return this.error(404, "notFound");
      const session = `https://upload-session.example/${++this.sequence}`;
      const meta = JSON.parse(String(init.body)) as Record<string, unknown>;
      this.sessions.set(session, { create: replace ? null : meta as Partial<FakeFile>, replace, meta });
      return new Response("", { status: 200, headers: { location: session } });
    }
    if (url.hostname.startsWith("upload-session")) {
      const session = this.sessions.get(input)!; const bytes = new Uint8Array(init.body as Uint8Array);
      if (this.quota.limit !== null && this.quota.usage + bytes.length > this.quota.limit) return this.error(403, "storageQuotaExceeded");
      this.quota.usage += bytes.length;
      if (session.replace) {
        const file = this.files.get(session.replace)!; file.bytes = bytes; file.version++;
        file.appProperties = { ...file.appProperties, ...(session.meta.appProperties as Record<string, string>) }; if (session.meta.name) file.name = String(session.meta.name);
        return json({ id: file.id });
      }
      const created = session.create!;
      return json({ id: this.seed({ name: created.name!, mimeType: created.mimeType!, parents: created.parents ?? [], appProperties: created.appProperties ?? {}, bytes }).id });
    }
    return this.error(404, "notFound");
  }) as unknown as typeof fetch;

  private error(status: number, reason: string): Response {
    return new Response(JSON.stringify({ error: { code: status, errors: [{ reason }] } }), { status });
  }
}
