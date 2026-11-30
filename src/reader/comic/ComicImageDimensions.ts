/** A comic page's pixel size, read from the first bytes of its file - without decoding it.
 *
 *  Opening an archive comic used to decode eight whole pages (tens of megabytes each, at once)
 *  just to learn their proportions, and every page drawn needed its size before it could be
 *  resized off the main thread. JPEG, PNG and WebP all state their size in their header.
 *
 *  Returns null whenever it is not certain - an unusual header, or a JPEG whose EXIF turns it on
 *  its side - and the caller decodes the image as before. */
export interface ComicImageSize { width: number; height: number; }

/** Enough for the size marker of any ordinary page (it follows the EXIF/ICC blocks in a JPEG). */
export const COMIC_HEADER_BYTES = 256 * 1024;

export function comicImageDimensions(bytes: Uint8Array): ComicImageSize | null {
  const size = bytes[0] === 0xff && bytes[1] === 0xd8 ? jpeg(bytes)
    : bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 ? png(bytes)
      : ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP" ? webp(bytes) : null;
  return size && size.width > 0 && size.height > 0 && size.width <= 65535 && size.height <= 65535 ? size : null;
}

const ascii = (bytes: Uint8Array, at: number, length: number): string => String.fromCharCode(...bytes.subarray(at, at + length));
const u16 = (bytes: Uint8Array, at: number, little = false): number => little ? bytes[at]! | bytes[at + 1]! << 8 : bytes[at]! << 8 | bytes[at + 1]!;
const u32 = (bytes: Uint8Array, at: number, little = false): number => little
  ? (bytes[at]! | bytes[at + 1]! << 8 | bytes[at + 2]! << 16 | bytes[at + 3]! << 24) >>> 0
  : (bytes[at]! << 24 | bytes[at + 1]! << 16 | bytes[at + 2]! << 8 | bytes[at + 3]!) >>> 0;

function png(bytes: Uint8Array): ComicImageSize | null {
  if (bytes.length < 24 || ascii(bytes, 12, 4) !== "IHDR") return null;
  return { width: u32(bytes, 16), height: u32(bytes, 20) };
}

function jpeg(bytes: Uint8Array): ComicImageSize | null {
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { at += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = u16(bytes, at + 2);
    if (length < 2) return null;
    // An EXIF orientation of 5 to 8 swaps width and height when the page is decoded.
    if (marker === 0xe1 && turnedSideways(bytes, at + 4, length - 2)) return null;
    // Start of frame (any baseline, progressive or lossless kind; not DHT, JPG or DAC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (at + 9 > bytes.length) return null;
      return { width: u16(bytes, at + 7), height: u16(bytes, at + 5) };
    }
    at += 2 + length;
  }
  return null;
}

function turnedSideways(bytes: Uint8Array, start: number, length: number): boolean {
  if (start + 14 > bytes.length || ascii(bytes, start, 4) !== "Exif") return false;
  const tiff = start + 6, end = Math.min(bytes.length, start + length);
  const little = ascii(bytes, tiff, 2) === "II";
  if (!little && ascii(bytes, tiff, 2) !== "MM") return false;
  const directory = tiff + u32(bytes, tiff + 4, little);
  if (directory + 2 > end) return false;
  const entries = u16(bytes, directory, little);
  for (let index = 0; index < entries; index++) {
    const entry = directory + 2 + index * 12;
    if (entry + 12 > end) return false;
    if (u16(bytes, entry, little) === 0x0112) return u16(bytes, entry + 8, little) >= 5;
  }
  return false;
}

function webp(bytes: Uint8Array): ComicImageSize | null {
  if (bytes.length < 30) return null;
  const chunk = ascii(bytes, 12, 4);
  if (chunk === "VP8 ") {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    return { width: u16(bytes, 26, true) & 0x3fff, height: u16(bytes, 28, true) & 0x3fff };
  }
  if (chunk === "VP8L") {
    if (bytes[20] !== 0x2f) return null;
    const bits = u32(bytes, 21, true);
    return { width: (bits & 0x3fff) + 1, height: (bits >>> 14 & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") {
    // With EXIF the decoder may turn it; the caller decodes instead.
    if (bytes[20]! & 0x08) return null;
    return { width: (bytes[24]! | bytes[25]! << 8 | bytes[26]! << 16) + 1, height: (bytes[27]! | bytes[28]! << 8 | bytes[29]! << 16) + 1 };
  }
  return null;
}
