import assert from "node:assert/strict";
import { it } from "node:test";
import { FlexiblePageCurl } from "../src/reader/page-turn/FlexiblePageCurl";

/* The strips of text the Phoenix showed on turns back: the previous sheet was photographed after it had
 * been hidden again (a thumb that wavered, or let go, before the asynchronous capture reached it), and
 * the few-dozen-pixel picture was cached for every later turn back from that page. */
type Face = { width: number; height: number };
type Sheet = { clientWidth: number; clientHeight: number; dataset: Record<string, string> };
const sheet = (): Sheet => ({ clientWidth: 360, clientHeight: 820, dataset: { page: "4" } });

function curl(faces: (element: Sheet, face: string) => Face, between: () => void = () => undefined) {
  const instance = new FlexiblePageCurl() as unknown as { captureFace: (element: Sheet, face: string) => Promise<Face>; snapshots: WeakMap<object, Map<string, Promise<unknown>>>; prepare(page: unknown, back: unknown): void };
  instance.captureFace = async (element, face) => { const result = faces(element, face); if (face === "front") between(); return result; };
  (FlexiblePageCurl as unknown as { breathe: () => Promise<void> }).breathe = async () => undefined;
  return instance;
}
const settle = async (instance: ReturnType<typeof curl>, page: Sheet) => {
  const pending = instance.snapshots.get(page)?.get("under:4");
  const outcome = await pending?.then(() => "ok", (error: Error) => error.message);
  await new Promise(resolve => setTimeout(resolve, 0));
  return { outcome, cached: Boolean(instance.snapshots.get(page)?.has("under:4")) };
};

it("virada para trás normal: as duas faces do tamanho da folha ficam guardadas", async () => {
  const page = sheet(), previous = sheet(), instance = curl(element => ({ width: element.clientWidth, height: element.clientHeight }));
  instance.prepare(page, previous);
  assert.deepEqual(await settle(instance, page), { outcome: "ok", cached: true });
});

it("a folha anterior escondida no meio da captura não é fotografada nem guardada", async () => {
  const page = sheet(), previous = sheet();
  const instance = curl(element => ({ width: element.clientWidth || 56, height: element.clientHeight || 73 }), () => { if (previous.dataset.hid) return; previous.dataset.hid = "1"; previous.clientWidth = 0; previous.clientHeight = 0; });
  instance.prepare(page, previous);
  assert.deepEqual(await settle(instance, page), { outcome: "PAGE_CURL_SOURCE_HIDDEN", cached: false });
  // The next turn back, with the sheet shown again, photographs it whole.
  previous.clientWidth = 360; previous.clientHeight = 820;
  instance.prepare(page, previous);
  assert.deepEqual(await settle(instance, page), { outcome: "ok", cached: true });
});

it("uma face menor que a folha (56x73 em vez de 360x820) é recusada: nunca vira faixas esticadas", async () => {
  const page = sheet(), previous = sheet();
  const instance = curl((element, face) => face === "source" ? { width: 56, height: 73 } : { width: 360, height: 820 });
  instance.prepare(page, previous);
  assert.deepEqual(await settle(instance, page), { outcome: "PAGE_CURL_FACE_SIZE", cached: false });
  assert.equal(page.dataset.curlCaptureError, "snapshot_failed");
});
