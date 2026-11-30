import { bindCoverBackdrop } from "../components/CoverBackdrop";
import { AudiobookPlayer, resumeAt, type AudiobookPlayerState, type AudiobookTarget } from "../audiobooks/AudiobookPlayer";
import { bindLongPress } from "../components/LongPress";
import { openAudiobookDeleteDialog } from "./AudiobookDeleteDialog";
import { LocalAudio, collectionsFromLocal, importSummary, type LocalAudioItem, type LocalAudioPlugin } from "../audiobooks/LocalAudioLibrary";
import { collectionIdOf, collectionsFromDrive, type AudiobookChapter, type AudiobookCollection, type AudiobookSourceState } from "../audiobooks/AudiobookLibrary";
import { GoogleDriveLibraryRepository } from "../external/GoogleDriveLibraryRepository";
import { PERSONAL_DRIVE_SYNC_VERSION, PersonalDriveLibraryService } from "../services/PersonalDriveLibraryService";
import { BaseView } from "./BaseView";
import { premiumBadge } from "../components/PremiumBadge";
import type { AudiobookCovers } from "../audiobooks/AudiobookCovers";
import { I18nManager, type TranslationKey } from "../i18n/I18nManager";

const tr = (key: TranslationKey, parameters?: Readonly<Record<string, string | number>>): string => I18nManager.shared.t(key, parameters);
const plural = (key: TranslationKey, count: number): string => I18nManager.shared.plural(key, count);

interface AudiobooksDependencies { sources: GoogleDriveLibraryRepository; service: PersonalDriveLibraryService; player: AudiobookPlayer; onAdd: () => void;
  /** Where each chapter was left: moving to another folder goes back to its last chapter heard. */
  progress?: { latest(ids?: ReadonlySet<string>): Promise<{ audiobookId: string; positionSeconds: number; durationSeconds?: number } | null> };
  /** Chapter and folder pictures (see AudiobookCovers); without it, the covers the listing gave. */
  covers?: AudiobookCovers;
  /** MP3 files from the phone; absent or unavailable where the app cannot add them. */
  localAudio?: Pick<LocalAudioPlugin, "pick" | "list" | "remove" | "addListener">; }

/** Bumped when listing an Audiolivros source keeps more about its covers; older listings are read once more. 1: cover image ids. */
export const AUDIO_COVER_RULES = 1;

/** One audio engine stays alive while this view swaps between shelf, miniplayer and full player. */
export class AudiobooksView extends BaseView {
  public constructor(private readonly dependencies: AudiobooksDependencies, private readonly onBack: () => void) { super(); }
  public render(): HTMLElement {
    const section = this.createElement("section", "page-shell audiobooks-view");
    const back = this.createElement("button", "link-button", this.t("ui.common.back")); back.type = "button"; back.addEventListener("click", this.onBack);
    const status = this.createElement("p", "audiobooks-shelf__status", tr("audio.loading")), shelf = this.createElement("div", "audiobooks-shelf");
    const main = this.createMainPlayer(), mini = this.createMiniPlayer(), full = this.createFullPlayer(); let collections: AudiobookCollection[] = [], active: AudiobookChapter | null = null, playerHistoryOpen = false, restored = false, visualChapterId = "", chapterListId = "", selectedCollectionId = "";
    const finishClose = (): void => { full.root.classList.remove("is-open"); window.setTimeout(() => { if (!full.root.classList.contains("is-open")) full.root.hidden = true; }, 280); };
    const closeFull = (fromHistory = false): void => {
      if (!full.root.classList.contains("is-open")) return;
      if (!fromHistory && playerHistoryOpen) { window.history.back(); return; }
      playerHistoryOpen = false; finishClose();
    };
    const onPopState = (): void => closeFull(true);
    const openFull = (): void => {
      if (!active || full.root.classList.contains("is-open")) return;
      try { window.history.pushState(window.history.state, "", window.location.href); playerHistoryOpen = true; } catch { playerHistoryOpen = false; }
      full.root.hidden = false; requestAnimationFrame(() => full.root.classList.add("is-open"));
    };
    mini.root.addEventListener("click", openFull); full.close.addEventListener("click", () => closeFull()); full.backdrop.addEventListener("click", () => closeFull()); window.addEventListener("popstate", onPopState);
    const previous = (): void => { void this.dependencies.player.previous().catch(() => undefined); }, next = (): void => { void this.dependencies.player.next().catch(() => undefined); };
    full.previous.addEventListener("click", previous); full.next.addEventListener("click", next); main.previous.addEventListener("click", previous); main.next.addEventListener("click", next);
    const rewind = (): void => this.dependencies.player.seekBy(-15), forward = (): void => this.dependencies.player.seekBy(15), seekMain = (): void => this.dependencies.player.seek(Number(main.timeline.value));
    full.rewind.addEventListener("click", rewind); full.forward.addEventListener("click", forward); main.rewind.addEventListener("click", rewind); main.forward.addEventListener("click", forward);
    full.speed.addEventListener("change", () => this.dependencies.player.setSpeed(Number(full.speed.value))); main.speed.addEventListener("change", () => this.dependencies.player.setSpeed(Number(main.speed.value))); full.timeline.addEventListener("input", () => this.dependencies.player.seek(Number(full.timeline.value))); main.timeline.addEventListener("input", seekMain);
    const changePlayback = (): void => { if (active) void this.dependencies.player.toggle(active, this.collectionFor(active, collections)?.chapters).catch(() => undefined); };
    mini.toggle.addEventListener("click", event => { event.stopPropagation(); changePlayback(); }); full.toggle.addEventListener("click", changePlayback); main.toggle.addEventListener("click", changePlayback); main.visual.addEventListener("click", openFull);
    const toggleList = (): void => { full.chapterList.hidden = !full.chapterList.hidden; full.listButton.setAttribute("aria-expanded", String(!full.chapterList.hidden)); };
    full.listButton.addEventListener("click", toggleList);
    const renderState = (state: AudiobookPlayerState): void => {
      mini.root.hidden = !state.chapter; if (!state.chapter) { main.toggle.disabled = true; main.previous.disabled = true; main.next.disabled = true;
        // The chapter on screen is gone (a local file was removed): back to how the screen starts.
        if (active) { active = null; visualChapterId = ""; chapterListId = ""; closeFull(); full.chapterList.replaceChildren(); main.title.textContent = tr("audio.chooseChapter"); main.collection.textContent = tr("audio.selectCollection"); main.status.textContent = tr("audio.readyToListen"); main.elapsed.textContent = "0:00"; main.total.textContent = "0:00"; main.timeline.value = "0"; fill(main.timeline, state); fill(full.timeline, state); main.rewind.disabled = true; main.forward.disabled = true; main.timeline.disabled = true; main.visual.replaceChildren(this.turntable()); main.visual.classList.remove("has-track", "is-playing"); full.cover.classList.remove("has-track", "is-playing"); }
        return; } active = state.chapter; const collection = this.collectionFor(active, collections), subtitle = active.volume || collection?.title || active.collection;
      // The chapter's own cover first (embedded, read by the player), then its folder's (see AudiobookCovers).
      if (state.artwork) this.dependencies.covers?.remember(active.id, state.artwork);
      const art = state.artwork || this.artOf(active);
      // The cover may be a large data URL: its length and ending tell covers apart well enough.
      const visualKey = `${active.id}|${art.length}:${art.slice(-48)}`;
      if (visualChapterId !== visualKey) { visualChapterId = visualKey; mini.cover.replaceChildren(this.cover(active, false, art)); main.visual.replaceChildren(this.turntable(active, art)); full.cover.replaceChildren(this.turntable(active, art)); main.visual.classList.add("has-track"); full.cover.classList.add("has-track"); }
      mini.title.textContent = active.title; mini.collection.textContent = subtitle; mini.progress.style.setProperty("--audiobook-progress", String(progressRatio(state))); mini.root.classList.toggle("is-playing", state.playing); mini.toggle.disabled = state.downloading; setToggle(mini.toggle, state.downloading ? "busy" : state.playing ? "pause" : "play");
      main.title.textContent = active.title; main.collection.textContent = subtitle; main.toggle.disabled = state.downloading; setToggle(main.toggle, state.downloading ? "busy" : state.cueing && !state.loading ? "stop" : state.playing ? "pause" : state.loading ? "busy" : "play"); const around = this.neighbours(active, collections), inFolder = collection?.chapters ?? [], at = inFolder.findIndex(value => value.id === active!.id); main.previous.disabled = at <= 0 && state.position <= 3 && !around.before; main.next.disabled = (at < 0 || at >= inFolder.length - 1) && !around.after; main.rewind.disabled = state.duration <= 0; main.forward.disabled = state.duration <= 0; main.timeline.disabled = state.duration <= 0; main.timeline.max = String(Math.max(1, state.duration)); main.timeline.value = String(Math.min(state.position, state.duration || 0)); main.elapsed.textContent = clock(state.position); main.total.textContent = clock(state.duration); main.speed.value = String(state.speed); main.visual.classList.toggle("is-playing", state.playing); main.visual.classList.toggle("is-cueing", state.cueing); main.visual.classList.toggle("is-downloading", state.downloading); main.status.textContent = state.downloading ? tr("audio.waitDownload", { percent: percent(state.progress) }) : state.loading ? tr("audio.loadingChapter") : state.cueing ? tr("audio.cueing") : state.playing ? tr("audio.playing") : state.position > 0 ? tr("audio.continueFrom", { time: clock(state.position) }) : tr("audio.ready");
      full.title.textContent = active.title; full.collection.textContent = subtitle; full.timeline.max = String(Math.max(1, state.duration)); full.timeline.value = String(Math.min(state.position, state.duration || 0)); full.elapsed.textContent = clock(state.position); full.total.textContent = clock(state.duration); full.toggle.disabled = state.downloading; setToggle(full.toggle, state.downloading ? "busy" : state.cueing && !state.loading ? "stop" : state.playing ? "pause" : state.loading ? "busy" : "play", state.downloading ? `${state.progress ?? 0}%` : undefined); fill(full.timeline, state); fill(main.timeline, state); full.previous.disabled = main.previous.disabled; full.next.disabled = main.next.disabled; full.speed.value = String(state.speed); full.root.classList.toggle("is-downloading", state.downloading);
      full.cover.classList.toggle("is-playing", state.playing); full.cover.classList.toggle("is-cueing", state.cueing); full.cover.classList.toggle("is-downloading", state.downloading); full.download.hidden = !state.downloading && !state.cueing; full.download.textContent = state.downloading ? tr("audio.waitDownload", { percent: percent(state.progress) }) : state.loading ? tr("audio.loadingChapterDrive") : state.cueing ? tr("audio.cueing") : "";
      const listId = `${collection?.id ?? ""}:${active.id}:${around.before?.id ?? ""}:${around.after?.id ?? ""}`;
      if (chapterListId !== listId) { chapterListId = listId; this.renderChapterList(full.chapterList, collection, active, chapter => { void this.dependencies.player.play(chapter, collection?.chapters).catch(() => undefined); }); full.chapterList.append(...this.contentLinks(active, collections, "li")); }
      if (state.error) status.textContent = state.error;
    };
    // Avançar after a folder's last chapter, Voltar before its first: the folders of the same source, in the shelf's order.
    this.dependencies.player.contents = { after: chapter => this.target(chapter, collections, 1), before: chapter => this.target(chapter, collections, -1) };
    let lastState: AudiobookPlayerState | null = null;
    const unsubscribe = this.dependencies.player.subscribe(state => { lastState = state; renderState(state); });
    // A picture arrived: only the images that change are replaced (lists are not rebuilt, nothing restarts).
    const stopCovers = this.dependencies.covers?.subscribe(() => {
      const chapters = new Map(collections.flatMap(collection => collection.chapters).map(chapter => [chapter.id, chapter]));
      section.querySelectorAll<HTMLElement>("[data-cover-chapter]").forEach(element => {
        const chapter = chapters.get(element.dataset.coverChapter ?? ""); if (!chapter) return;
        const url = this.artOf(chapter); if (url && element.dataset.art !== url) element.replaceWith(this.cover(chapter, element.dataset.large === "1", url));
      });
      visualChapterId = ""; if (lastState) renderState(lastState); display();
    }) ?? (() => undefined);
    // Each Audiolivros source is listed on its own, and its LP shows where that listing stands.
    const syncing = new Set<string>(), relisted = new Set<string>(), sourceStates = new Map<string, AudiobookSourceState>();
    const sync = async (sourceId: string): Promise<void> => {
      if (syncing.has(sourceId)) return;
      const source = (await this.dependencies.sources.all()).find(value => value.id === sourceId && value.contentType === "audiobook"); if (!source) return;
      syncing.add(sourceId); sourceStates.set(sourceId, { status: "syncing" }); requestDraw();
      try {
        // Listed before covers were kept by file id: listed once more from the start (nothing is duplicated:
        // entries are stored by file id; progress is untouched).
        const previous = await this.dependencies.sources.syncState(source.id), coversOutdated = Boolean(previous?.completed) && previous?.audioCovers !== AUDIO_COVER_RULES;
        const cached = await this.dependencies.sources.entries(source.id), resume = coversOutdated ? null : previous;
        await this.dependencies.service.listProgressively(source, cached, resume, new AbortController().signal, async (batch, state, _progress, folders) => {
          // A source retyped or removed meanwhile keeps nothing from this listing.
          const current = (await this.dependencies.sources.all()).find(value => value.id === source.id);
          if (current?.contentType !== "audiobook") return;
          if (folders.length) await this.dependencies.sources.appendFolders(source.id, folders);
          if (batch.length) await this.dependencies.sources.appendEntries(source.id, batch);
          await this.dependencies.sources.saveSyncState(source.id, state); requestDraw();
        });
        const finished = await this.dependencies.sources.syncState(source.id);
        if (finished?.completed) await this.dependencies.sources.saveSyncState(source.id, { ...finished, audioCovers: AUDIO_COVER_RULES });
        sourceStates.delete(sourceId);
      } catch (error) { sourceStates.set(sourceId, { status: "error", message: error instanceof Error && error.message ? error.message : tr("audio.readFailed") }); }
      finally { syncing.delete(sourceId); requestDraw(); }
    };
    // Redraws asked for while one is running collapse into one more.
    let drawing: Promise<void> | null = null, drawAgain = false, localLoaded = false;
    const requestDraw = (): void => { if (drawing) { drawAgain = true; return; } drawing = draw().catch(error => { status.textContent = error instanceof Error ? error.message : tr("audio.openFailed"); }).finally(() => { drawing = null; if (drawAgain) { drawAgain = false; requestDraw(); } }); };
    // Built once: the LPs below are kept and only updated, so a disc that slides out or back is
    // the same element and its transition runs to the end.
    const query = this.createElement("input", "input audiobooks-shelf__search") as HTMLInputElement; query.type = "search"; query.placeholder = tr("audio.search"); query.setAttribute("aria-label", query.placeholder);
    const carousel = this.createElement("div", "audiobook-collections-carousel"), list = this.createElement("div", "audiobooks-collections"), cards = new Map<string, { item: HTMLButtonElement; art: HTMLElement; artKey: string; title: HTMLElement; count: HTMLElement }>();
    const cardFor = (collection: AudiobookCollection) => {
      const known = cards.get(collection.id); if (known) return known;
      const item = this.createElement("button", "audiobook-collection-card") as HTMLButtonElement; item.type = "button"; item.dataset.collectionId = collection.id;
      const art = this.collectionArt(collection), title = this.createElement("strong", "audiobook-collection-card__title"), count = this.createElement("small", "audiobook-collection-card__count");
      item.append(art, title, count);
      // Looked up when held: the collection's chapters change while it is being listed.
      bindLongPress(item, () => { const current = collections.find(value => value.id === collection.id); if (current) this.holdCollection(current); });
      let dragged = false, origin = 0;
      item.addEventListener("pointerdown", event => { origin = event.clientX; dragged = false; }); item.addEventListener("pointermove", event => { if (Math.abs(event.clientX - origin) > 8) dragged = true; });
      // A touch opens the LP: its own tracks below, its subfolders as LPs to the right. Touching
      // the open one again goes back up a level; touching an ancestor goes straight back to it.
      item.addEventListener("click", event => {
        if (dragged) { event.preventDefault(); return; }
        const current = collections.find(value => value.id === collection.id) ?? collection, closing = selectedCollectionId === current.id;
        selectedCollectionId = closing ? current.parentId ?? "" : current.id;
        display(selectedCollectionId ? "open" : "close");
      });
      const card = { item, art, artKey: this.collectionArtKey(collection), title, count }; cards.set(collection.id, card); return card;
    };
    // The chapter list lives in a shell that opens and closes (height and fade) under the
    // carousel. Its content is rebuilt only when the open collection, the search or the
    // chapters change - a sync page or a second render does not restart the animation.
    const listInner = this.createElement("div", "audiobooks-collections__inner"); list.append(listInner);
    let listKey = "", closeTimer = 0;
    const openList = (): void => {
      window.clearTimeout(closeTimer);
      if (list.classList.contains("is-open")) return;
      list.removeAttribute("inert"); list.setAttribute("aria-hidden", "false");
      requestAnimationFrame(() => list.classList.add("is-open"));
    };
    const closeList = (): void => {
      if (!list.classList.contains("is-open")) { if (!listKey) listInner.replaceChildren(); return; }
      list.classList.remove("is-open"); list.setAttribute("inert", ""); list.setAttribute("aria-hidden", "true");
      // Emptied once the collapse is over, so nothing invisible is left to take a touch.
      closeTimer = window.setTimeout(() => { if (!list.classList.contains("is-open")) { listInner.replaceChildren(); listKey = ""; } }, 560);
    };
    list.setAttribute("inert", ""); list.setAttribute("aria-hidden", "true");
    const display = (intent?: "open" | "close"): void => {
      const term = fold(query.value), byId = new Map(collections.map(value => [value.id, value]));
      const trail = (id: string): AudiobookCollection[] => { const chain: AudiobookCollection[] = []; for (let node = byId.get(id); node; node = node.parentId ? byId.get(node.parentId) : undefined) chain.unshift(node); return chain; };
      // The levels, left to right: the sources, then the folders of the open source, then those of
      // the open folder, and so on - every ancestor and every sibling one touch away. A search
      // looks through every level at once.
      let open = trail(selectedCollectionId), available: AudiobookCollection[], levelStarts = new Set<string>();
      if (term) available = collections.filter(collection => fold(collection.title).includes(term) || collection.chapters.some(chapter => fold(`${chapter.title} ${chapter.volume ?? ""}`).includes(term)));
      else {
        available = collections.filter(collection => !collection.parentId);
        for (const node of open) { const children = (node.childIds ?? []).map(id => byId.get(id)).filter((value): value is AudiobookCollection => Boolean(value)); if (children[0]) levelStarts.add(children[0].id); available.push(...children); }
      }
      if (!available.some(value => value.id === selectedCollectionId)) { selectedCollectionId = ""; open = []; levelStarts = new Set(); if (!term) available = collections.filter(collection => !collection.parentId); }
      const ancestors = new Set(open.slice(0, -1).map(node => node.id));
      available.forEach((collection, index) => {
        const card = cardFor(collection), expanded = collection.id === selectedCollectionId;
        const artKey = this.collectionArtKey(collection);
        if (card.artKey !== artKey) { const art = this.collectionArt(collection); card.art.replaceWith(art); card.art = art; card.artKey = artKey; }
        card.title.textContent = collection.title; card.count.textContent = collectionSummary(collection); card.item.dataset.status = collection.status ?? "ready"; card.item.dataset.depth = String(collection.depth ?? 0);
        card.item.classList.toggle("is-expanded", expanded); card.item.setAttribute("aria-expanded", String(expanded));
        card.item.classList.toggle("is-ancestor", ancestors.has(collection.id)); card.item.classList.toggle("is-level-start", levelStarts.has(collection.id));
        // Moved only when its place changed: re-inserting an element would cut its transition.
        if (carousel.children[index] !== card.item) carousel.insertBefore(card.item, carousel.children[index] ?? null);
      });
      for (const [id, card] of cards) if (!available.some(value => value.id === id)) { card.item.remove(); cards.delete(id); }
      const collection = collections.find(value => value.id === selectedCollectionId);
      if (!collection) {
        // Closing by a tap brings the carousel back into view while the list folds away, so
        // the page does not jump when the content above the fold gets shorter.
        if (intent === "close" && carousel.getBoundingClientRect().top < 72) window.scrollBy({ top: carousel.getBoundingClientRect().top - 96, behavior: "smooth" });
        closeList(); status.textContent = available.length ? tr("audio.tapCollection") : tr("audio.noneFound"); return;
      }
      const chapters = collection.chapters.filter(chapter => !term || fold(`${collection.title} ${chapter.title} ${chapter.volume ?? ""}`).includes(term));
      const subfolders = collection.childIds?.length ?? 0;
      const near = this.neighbours(collection.chapters[0] ?? null, collections, collection);
      const key = `${collection.id}\u0000${term}\u0000${chapters.length}\u0000${subfolders}\u0000${collection.status ?? ""}\u0000${near.before?.id ?? ""}\u0000${near.after?.id ?? ""}`;
      if (key !== listKey) {
        listKey = key;
        const panel = this.createElement("section", "audiobook-collection"), heading = this.createElement("h2", "audiobook-collection__title", collection.title);
        // Where this folder is: each ancestor is a button back to it.
        if (collection.parentId) {
          const path = this.createElement("nav", "audiobook-collection__path"); path.setAttribute("aria-label", tr("audio.folderPath"));
          for (const ancestor of trail(collection.id).slice(0, -1)) {
            const step = this.createElement("button", "audiobook-collection__step", ancestor.title) as HTMLButtonElement; step.type = "button";
            step.addEventListener("click", () => { selectedCollectionId = ancestor.id; display("open"); });
            path.append(step);
          }
          panel.append(path);
        }
        if (!collection.chapters.length) panel.append(heading, this.createElement("p", "audiobook-collection__notice", subfolders && collection.status !== "error" ? tr("audio.noticeSubfolders") : collectionNotice(collection)));
        else {
          const items = this.createElement("ol", "audiobook-collection__chapters");
          // About a screen of rows opens with the list, one after another, so the opening is
          // seen at its real pace; the rest of a long collection follows once it is open, a
          // few dozen per frame, without animating rows that are still below the fold.
          const row = (index: number) => { const value = this.chapter(chapters[index]!, index + 1, collection.chapters); value.style.setProperty("--i", String(Math.min(index, 12))); return value; };
          const first = Math.min(chapters.length, 24);
          for (let index = 0; index < first; index++) items.append(row(index));
          panel.append(heading, items, ...this.contentLinks(collection.chapters[0]!, collections, "div"));
          let next = first;
          const more = (): void => {
            if (listKey !== key || !items.isConnected) return;
            const end = Math.min(chapters.length, next + 40), batch = document.createDocumentFragment();
            for (; next < end; next++) { const value = row(next); value.classList.add("audiobook-chapter--later"); batch.append(value); }
            items.append(batch); if (next < chapters.length) requestAnimationFrame(more);
          };
          if (next < chapters.length) window.setTimeout(() => requestAnimationFrame(more), 600);
        }
        listInner.replaceChildren(panel);
      }
      openList();
      // Opened by a tap: its subfolders slide into view in the carousel, and the title and the
      // first chapters come into view, gently.
      if (intent === "open") window.setTimeout(() => {
        const first = collection.childIds?.[0] ? cards.get(collection.childIds[0])?.item : undefined, selected = cards.get(collection.id)?.item;
        const target = first ?? selected;
        if (target) carousel.scrollTo({ left: Math.max(0, target.offsetLeft - carousel.offsetLeft - (first && selected ? selected.offsetWidth * .35 : 0)), behavior: "smooth" });
        const top = list.getBoundingClientRect().top, room = window.innerHeight; if (top > room * .62) window.scrollBy({ top: top - room * .38, behavior: "smooth" });
      }, 120);
      if (!collection.chapters.length) { status.textContent = ""; return; }
      status.textContent = collection.status === "syncing" ? plural("audio.chaptersSoFar", chapters.length) : plural("audio.chaptersInCollection", chapters.length);
    };
    query.addEventListener("input", () => display());
    // MP3 files from the phone: read once, then only when the list changes. No video and no limit.
    const localAudio = this.dependencies.localAudio ?? (LocalAudio.available ? LocalAudio.plugin : null);
    let localItems: LocalAudioItem[] = [];
    const reloadLocal = async (): Promise<void> => { localItems = localAudio ? (await localAudio.list().catch(() => ({ items: [] as LocalAudioItem[] }))).items : []; };
    const addLocal = localAudio ? this.createElement("button", "button button--secondary audiobooks-add-local", tr("audio.local.add")) as HTMLButtonElement : null;
    // Its own line: the screen's status line is rewritten whenever the shelf is drawn.
    const localNotice = this.createElement("p", "audiobooks-local-notice"); localNotice.setAttribute("role", "status");
    const localBox = addLocal ? this.createElement("div", "audiobooks-local") : null; if (localBox && addLocal) localBox.append(addLocal, localNotice);
    if (addLocal && localAudio) {
      addLocal.type = "button";
      addLocal.addEventListener("click", () => void (async () => {
        addLocal.disabled = true;
        const watching = await localAudio.addListener("progress", value => { localNotice.textContent = tr("audio.local.importing", { current: value.current, total: value.total }); }).catch(() => null);
        try {
          const result = await localAudio.pick();
          localNotice.textContent = result.cancelled ? "" : importSummary(result, (key, parameters) => tr(key, parameters));
          if (result.imported.length) { await reloadLocal(); requestDraw(); }
        } catch { localNotice.textContent = tr("audio.local.pickFailed"); }
        finally { addLocal.disabled = false; void watching?.remove(); }
      })());
    }
    // Holding a track or a folder (or the ✕ of a track) asks what to delete. The player lets go first.
    const deleteTarget = async (target: { chapter?: AudiobookChapter; collection?: AudiobookCollection }): Promise<void> => {
      const choice = await openAudiobookDeleteDialog(target);
      if (!choice) return;
      const gone = choice === "track" && target.chapter ? [target.chapter] : [...(target.collection?.chapters ?? [])];
      for (const chapter of gone) await this.dependencies.player.forget(chapter.id);
      for (const chapter of gone) if (chapter.localUri) await localAudio?.remove({ id: chapter.fileId }).catch(() => undefined);
      // A Drive folder goes to the same trash as anywhere else in the app, and can come back.
      if (choice === "folder" && target.collection && !gone.some(chapter => chapter.localUri)) await this.dependencies.sources.remove(target.collection.id, "audiolivros");
      await reloadLocal(); chapterListId = ""; listKey = ""; requestDraw();
    };
    this.holdChapter = chapter => void deleteTarget({ chapter, collection: this.collectionFor(chapter, collections) });
    // A folder inside a source cannot leave the app alone (it would come back with the next listing):
    // holding it offers its source, named, with every track below it.
    this.holdCollection = collection => {
      let root = collection; while (root.parentId) { const parent = collections.find(value => value.id === root.parentId); if (!parent) break; root = parent; }
      void deleteTarget({ collection: { ...root, chapters: root.descendants ?? root.chapters } });
    };
    const draw = async (): Promise<void> => {
      if (!localLoaded) { localLoaded = true; await reloadLocal(); }
      const sources = await this.dependencies.sources.all(), entries = await this.dependencies.sources.entries(), folderCovers = new Map<string, string>();
      for (const source of sources.filter(value => value.contentType === "audiobook")) for (const node of await this.dependencies.sources.folders(source.id)) if (node.coverFileId) folderCovers.set(node.folderId, node.coverFileId);
      collections = [...collectionsFromDrive(sources, entries, sourceStates, folderCovers), ...collectionsFromLocal(localItems, tr("audio.local.collection"))];
      // Back where the listener stopped: the last chapter, at its position, ready to continue.
      if (!restored && collections.some(collection => collection.chapters.length)) { restored = true; void this.dependencies.player.restore(collections.map(collection => collection.chapters)).catch(() => undefined); }
      for (const source of sources.filter(value => value.contentType === "audiobook")) {
        const syncState = await this.dependencies.sources.syncState(source.id), cached = entries.filter(entry => entry.sourceId === source.id && entry.contentType === "audiobook");
        // A folder that was listed empty is read once more each time this screen opens: its
        // audio may have been added since, or the listing may have run under another type.
        const emptyBefore = Boolean(syncState?.completed) && cached.length === 0 && !relisted.has(source.id);
        const coversOutdated = Boolean(syncState?.completed) && syncState?.audioCovers !== AUDIO_COVER_RULES && !relisted.has(`covers:${source.id}`);
        if ((syncState && !syncState.completed) || (!syncState && cached.length === 0) || syncState?.version !== PERSONAL_DRIVE_SYNC_VERSION || emptyBefore || coversOutdated) { if (emptyBefore) relisted.add(source.id); if (coversOutdated) relisted.add(`covers:${source.id}`); void sync(source.id); }
      }
      if (!collections.length) { cards.clear(); carousel.replaceChildren(); shelf.replaceChildren(this.empty(localBox)); status.textContent = ""; return; }
      if (query.parentElement !== shelf) shelf.replaceChildren(...(localBox ? [localBox] : []), query, carousel, list);
      display();
    };
    // While the main player is on screen the mini player is a duplicate; on a short (landscape)
    // screen it would sit on top of it, so there it steps aside (see home.css).
    if (typeof IntersectionObserver === "function") { const watch = new IntersectionObserver(([entry]) => section.classList.toggle("is-main-player-visible", Boolean(entry?.isIntersecting && entry.intersectionRatio > .25)), { threshold: [0, .25, .5] }); watch.observe(main.root); }
    const top = this.createElement("div", "audiobooks-view__top"); top.append(back, premiumBadge("audio")); section.append(top, main.root, status, shelf, mini.root, full.root); requestDraw(); section.addEventListener("DOMNodeRemoved", () => { unsubscribe(); stopCovers(); window.removeEventListener("popstate", onPopState); }, { once: true }); return section;
  }
  private createMainPlayer() { const root = this.createElement("section", "audiobook-main-player"), visual = this.createElement("button", "audiobook-main-player__visual") as HTMLButtonElement, copy = this.createElement("div", "audiobook-main-player__copy"), title = this.createElement("strong", "audiobook-main-player__title", tr("audio.chooseChapter")), collection = this.createElement("span", "audiobook-main-player__collection", tr("audio.selectCollection")), status = this.createElement("span", "audiobook-main-player__status", tr("audio.readyToListen")), timeline = this.createElement("input", "audiobook-main-player__timeline") as HTMLInputElement, elapsed = this.createElement("span", "audiobook-main-player__time", "0:00"), total = this.createElement("span", "audiobook-main-player__time", "0:00"), controls = this.createElement("div", "audiobook-main-player__controls"), previous = control("previous", tr("audio.previous")), toggle = control("toggle", tr("audio.playPause")), next = control("next", tr("audio.next")), rewind = control("rewind", tr("audio.rewind")), forward = control("forward", tr("audio.forward")), speed = document.createElement("select"); visual.type = "button"; visual.setAttribute("aria-label", tr("audio.openFull")); visual.append(this.turntable()); timeline.type = "range"; timeline.min = "0"; timeline.max = "1"; timeline.step = ".1"; timeline.value = "0"; timeline.disabled = true; timeline.setAttribute("aria-label", tr("audio.position")); speed.setAttribute("aria-label", tr("audio.speed")); [0.75, 1, 1.25, 1.5, 1.75, 2].forEach(value => { const option = document.createElement("option"); option.value = String(value); option.textContent = `${new Intl.NumberFormat(I18nManager.shared.locale).format(value)}×`; speed.append(option); }); speed.value = "1"; previous.disabled = true; toggle.disabled = true; next.disabled = true; rewind.disabled = true; forward.disabled = true; speed.className = "audiobook-speed"; controls.append(rewind, previous, toggle, next, forward); const times = this.createElement("div", "audiobook-main-player__times"); times.append(elapsed, speed, total); copy.append(title, collection, status); root.append(visual, copy, timeline, times, controls); return { root, visual, title, collection, status, timeline, elapsed, total, previous, toggle, next, rewind, forward, speed }; }
  private createMiniPlayer() { const root = this.createElement("section", "audiobook-miniplayer"), cover = this.createElement("span", "audiobook-miniplayer__cover"), copy = this.createElement("span", "audiobook-miniplayer__copy"), title = this.createElement("strong", "audiobook-miniplayer__title"), collection = this.createElement("small", "audiobook-miniplayer__collection"), toggle = control("toggle", tr("audio.playPause"), "audiobook-miniplayer__toggle"), progress = this.createElement("span", "audiobook-miniplayer__progress"); root.hidden = true; root.setAttribute("role", "button"); root.tabIndex = 0; copy.append(title, collection); root.append(cover, copy, toggle, progress); return { root, cover, title, collection, toggle, progress }; }
  private createFullPlayer() { const root = this.createElement("section", "audiobook-full-player"), backdrop = this.createElement("button", "audiobook-full-player__backdrop") as HTMLButtonElement, panel = this.createElement("div", "audiobook-full-player__panel"), close = this.createElement("button", "audiobook-full-player__close", tr("audio.close")) as HTMLButtonElement, cover = this.createElement("div", "audiobook-full-player__cover"), title = this.createElement("h2", "audiobook-full-player__title"), collection = this.createElement("p", "audiobook-full-player__collection"), download = this.createElement("p", "audiobook-full-player__download"), timeline = this.createElement("input", "audiobook-full-player__timeline") as HTMLInputElement, elapsed = this.createElement("span", "audiobook-full-player__time", "0:00"), total = this.createElement("span", "audiobook-full-player__time", "0:00"), previous = control("previous", tr("audio.previous")), rewind = control("rewind", tr("audio.rewind")), toggle = control("toggle", tr("audio.playPause")), forward = control("forward", tr("audio.forward")), next = control("next", tr("audio.next")), speed = document.createElement("select"), listButton = button(tr("audio.chapters"), tr("audio.openChapterList")), chapterList = this.createElement("ol", "audiobook-full-player__chapters"); root.hidden = true; backdrop.type = "button"; backdrop.setAttribute("aria-label", tr("audio.closePlayer")); close.type = "button"; close.setAttribute("aria-label", tr("audio.backToAudiobooks")); download.hidden = true; download.setAttribute("role", "status"); timeline.type = "range"; timeline.min = "0"; timeline.max = "1"; timeline.step = "0.1"; timeline.value = "0"; timeline.setAttribute("aria-label", tr("audio.positionShort")); speed.className = "audiobook-full-player__speed audiobook-speed"; speed.setAttribute("aria-label", tr("audio.speed")); [0.75, 1, 1.25, 1.5, 1.75, 2].forEach(value => { const option = document.createElement("option"); option.value = String(value); option.textContent = `${new Intl.NumberFormat(I18nManager.shared.locale).format(value)}×`; speed.append(option); }); speed.value = "1"; const times = this.createElement("div", "audiobook-full-player__times"); times.append(elapsed, speed, total); const controls = this.createElement("div", "audiobook-full-player__controls"); controls.append(rewind, previous, toggle, next, forward); const options = this.createElement("div", "audiobook-full-player__options"); options.append(listButton); chapterList.hidden = true; const top = this.createElement("div", "audiobook-full-player__top"); top.append(close, premiumBadge("audio-player")); panel.append(top, cover, title, collection, download, timeline, times, controls, options, chapterList); root.append(backdrop, panel); return { root, backdrop, close, cover, title, collection, download, timeline, elapsed, total, previous, rewind, toggle, forward, next, speed, listButton, chapterList }; }
  /** The folders with chapters just before and after this one's, in the shelf's order, within the same source. */
  private neighbours(chapter: AudiobookChapter | null, collections: readonly AudiobookCollection[], own?: AudiobookCollection): { before: AudiobookCollection | null; after: AudiobookCollection | null } {
    const current = own ?? (chapter ? this.collectionFor(chapter, collections) : undefined);
    const index = current ? collections.findIndex(value => value.id === current.id) : -1;
    if (index < 0) return { before: null, after: null };
    const byId = new Map(collections.map(value => [value.id, value]));
    const root = (collection: AudiobookCollection): string => { let node = collection; while (node.parentId && byId.has(node.parentId)) node = byId.get(node.parentId)!; return node.id; };
    const home = root(current!), sameSource = (value: AudiobookCollection) => value.chapters.length > 0 && root(value) === home;
    let before: AudiobookCollection | null = null, after: AudiobookCollection | null = null;
    for (let at = index - 1; at >= 0 && !before; at--) if (sameSource(collections[at]!)) before = collections[at]!;
    for (let at = index + 1; at < collections.length && !after; at++) if (sameSource(collections[at]!)) after = collections[at]!;
    return { before, after };
  }
  /** Where moving to the next (1) or previous (-1) folder goes: its last chapter heard, where it was left -
   *  or the one after it, if that one was heard to the end - and otherwise its first chapter. */
  private async target(chapter: AudiobookChapter, collections: readonly AudiobookCollection[], direction: 1 | -1): Promise<AudiobookTarget | null> {
    const around = this.neighbours(chapter, collections), folder = direction === 1 ? around.after : around.before;
    if (!folder) return null;
    const chapters = folder.chapters, latest = await this.dependencies.progress?.latest(new Set(chapters.map(value => value.id))).catch(() => null);
    let index = latest ? chapters.findIndex(value => value.id === latest.audiobookId) : -1;
    if (index >= 0 && latest && resumeAt(latest) === 0 && latest.positionSeconds > 0 && index + 1 < chapters.length) index += 1;
    return { chapter: chapters[Math.max(0, index)]!, queue: chapters, title: folder.title };
  }
  /** "Conteúdo anterior: …" and "Próximo conteúdo: …": discreet links under a folder's chapters. */
  private contentLinks(chapter: AudiobookChapter, collections: readonly AudiobookCollection[], tag: "li" | "div"): HTMLElement[] {
    const around = this.neighbours(chapter, collections), links: HTMLElement[] = [];
    for (const [folder, key, direction] of [[around.before, "audio.previousContent", -1], [around.after, "audio.nextContent", 1]] as const) {
      if (!folder) continue;
      const holder = this.createElement(tag, `audiobook-content-link audiobook-content-link--${direction === 1 ? "next" : "previous"}`), link = this.createElement("button", "audiobook-content-link__button", tr(key, { name: folder.title })) as HTMLButtonElement;
      link.type = "button"; link.addEventListener("click", () => void this.target(chapter, collections, direction).then(target => target ? this.dependencies.player.play(target.chapter, target.queue) : undefined).catch(() => undefined));
      holder.append(link); links.push(holder);
    }
    return links;
  }
  /** A chapter's picture now (see AudiobookCovers), asked for if not known yet; the listing's own link only without the service. */
  private artOf(chapter: AudiobookChapter): string {
    const covers = this.dependencies.covers; if (!covers) return chapter.coverUrl || chapter.thumbnailUrl || "";
    covers.request(chapter); return covers.peek(chapter);
  }
  /** What the LP sleeve shows; a new picture rebuilds it. */
  private collectionArtKey(collection: AudiobookCollection): string { return this.dependencies.covers ? this.dependencies.covers.peekCollection(collection) || (collection.chapters[0] ? this.dependencies.covers.peek(collection.chapters[0]) : "") : collectionArtKey(collection); }
  private holdChapter: (chapter: AudiobookChapter) => void = () => undefined;
  private holdCollection: (collection: AudiobookCollection) => void = () => undefined;
  private empty(addLocal: HTMLElement | null): HTMLElement { const empty = this.createElement("div", "audiobooks-empty"), icon = this.createElement("span", "audiobooks-empty__icon", "♫"), add = this.createElement("button", "button button--primary audiobooks-empty__add", tr("audio.addFolder")) as HTMLButtonElement; icon.setAttribute("aria-hidden", "true"); add.type = "button"; add.addEventListener("click", this.dependencies.onAdd); empty.append(icon, this.createElement("h2", "audiobooks-empty__title", tr("audio.emptyTitle")), this.createElement("p", "audiobooks-empty__copy", tr("audio.emptyCopy")), add, ...(addLocal ? [addLocal] : [])); return empty; }
  private collectionArt(collection: AudiobookCollection): HTMLElement { const root = this.createElement("span", "audiobook-lp"), sleeve = this.createElement("span", "audiobook-lp__sleeve"), disc = this.createElement("span", "audiobook-lp__disc"), label = this.createElement("span", "audiobook-lp__label"), hole = this.createElement("span", "audiobook-lp__hole"), below = collection.descendants ?? collection.chapters, chapter = below.find(value => value.coverUrl || value.thumbnailUrl) ?? below[0], url = this.dependencies.covers ? (this.dependencies.covers.requestCollection(collection), this.dependencies.covers.peekCollection(collection)) || (below[0] ? this.artOf(below[0]) : "") : chapter?.coverUrl || chapter?.thumbnailUrl; if (url) { const image = document.createElement("img"); image.src = url; image.alt = ""; image.loading = "lazy"; image.addEventListener("error", () => { image.remove(); sleeve.classList.add("is-fallback"); sleeve.append(this.createElement("span", "audiobook-lp__brand", "LUMEO"), this.createElement("span", "audiobook-lp__note", "♫")); }, { once: true }); sleeve.append(image); } else { sleeve.classList.add("is-fallback"); sleeve.append(this.createElement("span", "audiobook-lp__brand", "LUMEO"), this.createElement("span", "audiobook-lp__note", "♫")); } label.textContent = "♫"; disc.append(label, hole); root.append(disc, sleeve); return root; }
  /** Decorative record: its label belongs to the rotating platter; the tone arm stays still. */
  private turntable(chapter?: AudiobookChapter, art = ""): HTMLElement { const turntable = this.createElement("div", "audiobook-turntable"), record = this.createElement("span", "audiobook-turntable__record"), label = this.createElement("span", "audiobook-turntable__label"), brand = this.createElement("span", "audiobook-turntable__brand", "LUMEO"), note = this.createElement("span", "audiobook-turntable__note", "♫"), hole = this.createElement("span", "audiobook-turntable__hole"), arm = this.createElement("span", "audiobook-turntable__arm"), stylus = this.createElement("span", "audiobook-turntable__stylus"), url = art || chapter?.coverUrl || chapter?.thumbnailUrl; turntable.setAttribute("aria-hidden", "true"); if (url) { const image = document.createElement("img"); image.className = "audiobook-turntable__cover"; image.src = url; image.alt = ""; image.addEventListener("error", () => { image.remove(); label.append(brand, note); }, { once: true }); label.append(image); } else label.append(brand, note); record.append(label, hole); arm.append(stylus); turntable.append(record, arm); return turntable; }
  private cover(chapter: AudiobookChapter, large = false, art = ""): HTMLElement { const cover = this.createElement("div", large ? "audiobook-cover audiobook-cover--large" : "audiobook-cover"), url = art || this.artOf(chapter); cover.dataset.coverChapter = chapter.id; cover.dataset.art = url; if (large) cover.dataset.large = "1"; if (url) { const image = document.createElement("img"); image.src = url; image.alt = tr("audio.coverOf", { name: chapter.collection }); image.loading = "lazy"; image.addEventListener("error", () => { image.remove(); cover.classList.add("audiobook-cover--placeholder"); cover.textContent = "♫"; }, { once: true }); cover.append(image); bindCoverBackdrop(cover, image); } else { cover.classList.add("audiobook-cover--placeholder"); cover.textContent = "♫"; } return cover; }
  private chapter(chapter: AudiobookChapter, number: number, queue: readonly AudiobookChapter[]): HTMLElement { const item = this.createElement("li", "audiobook-chapter"), copy = this.createElement("div", "audiobook-chapter__copy"), title = this.createElement("strong", "audiobook-chapter__title", `${number}. ${chapter.title}`), meta = this.createElement("span", "audiobook-chapter__meta", humanSize(chapter.size)), art = this.cover(chapter); copy.append(title, meta); const action = this.createElement("button", "audiobook-chapter__play", "▶") as HTMLButtonElement; action.type = "button"; action.setAttribute("aria-label", tr("audio.playTitle", { title: chapter.title })); action.addEventListener("click", () => void this.dependencies.player.toggle(chapter, queue).catch(() => undefined)); item.append(art, copy, action); bindLongPress(item, () => this.holdChapter(chapter)); return item; }
  private renderChapterList(list: HTMLElement, collection: AudiobookCollection | undefined, active: AudiobookChapter, play: (chapter: AudiobookChapter) => void): void { list.replaceChildren(); if (!collection) return; collection.chapters.forEach((chapter, index) => { const item = this.createElement("li", "audiobook-full-player__chapter"), action = this.createElement("button", "") as HTMLButtonElement, copy = this.createElement("span", "audiobook-full-player__chapter-copy"), title = this.createElement("strong", "", `${index + 1}. ${chapter.title}`), meta = this.createElement("small", "", humanSize(chapter.size)); action.type = "button"; action.classList.toggle("is-current", chapter.id === active.id); action.setAttribute("aria-label", tr("audio.playTitle", { title: chapter.title })); copy.append(title, meta); action.append(this.cover(chapter), copy, this.createElement("span", "audiobook-full-player__chapter-action", chapter.id === active.id ? "❚❚" : "▶")); action.addEventListener("click", () => play(chapter)); item.append(action); bindLongPress(action, () => this.holdChapter(chapter));
    if (chapter.localUri) { const remove = this.createElement("button", "audiobook-full-player__chapter-remove", "✕") as HTMLButtonElement; remove.type = "button"; remove.setAttribute("aria-label", tr("audio.local.remove", { title: chapter.title })); remove.addEventListener("click", () => this.holdChapter(chapter)); item.classList.add("is-local"); item.append(remove); }
    list.append(item); }); }
  /** The folder the chapter is directly in: its tracks are the queue, never those of other folders. */
  private collectionFor(chapter: AudiobookChapter, collections: readonly AudiobookCollection[]): AudiobookCollection | undefined { const id = collectionIdOf(chapter); return collections.find(collection => collection.id === id) ?? collections.find(collection => collection.id === chapter.sourceId); }
}
/** The player's controls, drawn as in the Lumeo player design: skip marks, a gold play disc, "15". */
const ICON_PATHS = {
  previous: "M6 5.5h2.4v13H6zM9.6 12 18.5 5.5v13z",
  next: "M15.6 5.5H18v13h-2.4zM5.5 18.5v-13l8.9 6.5z",
  play: "M8.5 5.6v12.8L19 12z",
  pause: "M7 5.5h3.6v13H7zM13.4 5.5H17v13h-3.4z",
  stop: "M7 7h10v10H7z",
} as const;
function svgIcon(path: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false"); svg.classList.add("audiobook-control__icon");
  shape.setAttribute("d", path); shape.setAttribute("fill", "currentColor"); svg.append(shape); return svg;
}
function control(kind: "previous" | "next" | "toggle" | "rewind" | "forward", label: string, extraClass = ""): HTMLButtonElement {
  const value = document.createElement("button"); value.type = "button"; value.setAttribute("aria-label", label);
  value.className = `audiobook-control audiobook-control--${kind}${extraClass ? ` ${extraClass}` : ""}`;
  if (kind === "rewind" || kind === "forward") value.textContent = "15";
  else if (kind === "toggle") setToggle(value, "play");
  else value.append(svgIcon(ICON_PATHS[kind]));
  return value;
}
/** The play button's face: play, pause, stop (the arm is still moving), busy (spinner or a percentage). */
function setToggle(button: HTMLButtonElement, mode: "play" | "pause" | "stop" | "busy", text?: string): void {
  const face = `${mode}:${text ?? ""}`; if (button.dataset.face === face) return; button.dataset.face = face;
  button.dataset.mode = mode;
  if (mode === "busy") { const spinner = document.createElement("span"); spinner.className = text ? "audiobook-control__percent" : "audiobook-control__spinner"; if (text) spinner.textContent = text; button.replaceChildren(spinner); return; }
  button.replaceChildren(svgIcon(ICON_PATHS[mode]));
}
/** How much of the chapter is behind the playhead, for the gold part of the progress bar. */
function fill(timeline: HTMLInputElement, state: AudiobookPlayerState): void {
  timeline.style.setProperty("--audiobook-fill", `${state.duration > 0 ? Math.min(100, Math.max(0, state.position / state.duration * 100)) : 0}%`);
}
function button(text: string, label: string): HTMLButtonElement { const value = document.createElement("button"); value.type = "button"; value.textContent = text; value.setAttribute("aria-label", label); return value; }
function clock(seconds: number): string { const whole = Math.max(0, Math.round(seconds)), minutes = Math.floor(whole / 60), remaining = whole % 60; return `${minutes}:${String(remaining).padStart(2, "0")}`; }
function progressRatio(state: AudiobookPlayerState): number { return state.duration > 0 ? Math.max(0, Math.min(1, state.position / state.duration)) : 0; }
function percent(value: number | null): number { return Math.max(0, Math.min(100, Math.round(value ?? 0))); }
function humanSize(value?: string): string { const bytes = Number(value); return Number.isFinite(bytes) && bytes > 0 ? `${(bytes / 1024 / 1024).toLocaleString(I18nManager.shared.locale, { maximumFractionDigits: 1 })} MB` : tr("audio.chapter"); }
function fold(value: string): string { return value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR"); }

/** What the LP says under its title. */
function collectionSummary(collection: AudiobookCollection): string {
  const count = collection.chapters.length, folders = collection.childIds?.length ?? 0;
  // Its own tracks and its subfolders (a folder holding only subfolders says just that).
  const chapters = [count || !folders ? plural("audio.chapterCount", count) : "", folders ? plural("audio.folderCount", folders) : ""].filter(Boolean).join(" · ");
  switch (collection.status) {
    case "syncing": return count || folders ? `${chapters} · ${tr("audio.badgeSyncing")}` : tr("audio.badgeSyncing");
    case "empty": return tr("audio.badgeNoAudio");
    case "error": return tr("audio.badgeNoAccess");
    default: return chapters;
  }
}
/** The message in place of the chapter list when a collection has none yet. */
function collectionNotice(collection: AudiobookCollection): string {
  if (collection.status === "syncing") return tr("audio.noticeSyncing");
  if (collection.status === "error") return tr("audio.noticeError", { message: collection.message ?? tr("audio.readFailed") });
  return tr("audio.noticeEmpty");
}
/** The LP sleeve shows the first chapter cover found; a new one replaces the art. */
function collectionArtKey(collection: AudiobookCollection): string {
  const below = collection.descendants ?? collection.chapters, chapter = below.find(value => value.coverUrl || value.thumbnailUrl) ?? below[0];
  return chapter?.coverUrl || chapter?.thumbnailUrl || "";
}
