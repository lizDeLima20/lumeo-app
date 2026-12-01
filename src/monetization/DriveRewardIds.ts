/**
 * The reward ids of a Drive link and of an audiobook chapter, made on the phone so that the Drive id
 * itself never goes to Lumeo's server (docs/GOOGLE_OAUTH_VERIFICATION.md, "dados do Drive no servidor").
 * The server already keeps only this hash; with "~" it receives the hash instead of the id and
 * arrives at the same key, so nothing paid before is charged again.
 *
 * NOT WIRED YET, on purpose: a server older than rewardsService's linkKeyOf/audioChapterKeyOf
 * refuses "~" (INVALID_ARGUMENT). Order: deploy the server first, then an app version that uses this.
 */
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/** "link:~<sha256('lumeo-link:' + folderId)>" */
export async function hashedLinkHoldId(folderId: string): Promise<string> { return `link:~${await sha256Hex(`lumeo-link:${folderId}`)}`; }

/** "audio:~<sha256('lumeo-audio-chapter:' + fileId)>" */
export async function hashedAudioHoldId(fileId: string): Promise<string> { return `audio:~${await sha256Hex(`lumeo-audio-chapter:${fileId}`)}`; }
