/**
 * Copies text to the clipboard on Android's WebView too. The asynchronous Clipboard API is often
 * refused there - or never answers - so it gets a short time and then the classic copy command,
 * which the WebView allows while the tap that asked for it is still recent. True when copied.
 */
export async function copyText(text: string, wait = 1500): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      const copied = await Promise.race([navigator.clipboard.writeText(text).then(() => true), new Promise<boolean>(resolve => setTimeout(() => resolve(false), wait))]);
      if (copied) return true;
    }
  } catch { /* refused: try the copy command */ }
  const area = document.createElement("textarea");
  area.value = text; area.setAttribute("readonly", ""); area.setAttribute("aria-hidden", "true");
  area.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.append(area);
  try { area.select(); area.setSelectionRange(0, text.length); return document.execCommand("copy"); }
  catch { return false; }
  finally { area.remove(); }
}
