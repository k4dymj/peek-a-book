import { Buffer } from "node:buffer";

const byteLimit = 180 * 1024;
const sideLimit = 960;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalid(message) {
  throw Object.assign(new Error(message), { status: 400 });
}

function cleanJpeg(base64) {
  if (
    typeof base64 !== "string" ||
    !base64.length ||
    base64.length > Math.ceil(byteLimit / 3) * 4 ||
    base64.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)
  ) {
    invalid("Upload a JPEG of 180 KiB or less.");
  }
  const source = Buffer.from(base64, "base64");
  if (
    source.toString("base64") !== base64 ||
    source.length < 4 ||
    source.length > byteLimit ||
    source.readUInt16BE(0) !== 0xffd8 ||
    source.readUInt16BE(source.length - 2) !== 0xffd9
  ) {
    invalid("Upload a complete JPEG image.");
  }
  return cleanBaseline(source);

}

// The listing form converts every input to a browser-encoded JPEG on canvas.
// Keep only baseline coding information and a single complete scan. In particular,
// never serve caller-supplied APP, EXIF, XMP, ICC, thumbnails or comment segments.
// This is a bounded container scrub, not a pixel decoder; don't infer that the
// contents of a photo are appropriate or that its entropy data is fully decodable.
const fixedHeader = Buffer.from(
  "ffd8ffe000104a46494600010100000100010000",
  "hex",
);
function cleanBaseline(source) {
  const reject = () => invalid("Choose a readable JPEG up to 960 pixels on each side.");
  const kept = [fixedHeader];
  let index = 2;
  let frame;
  let quant = 0;
  let dc = 0;
  let ac = 0;
  let restart = 0;
  for (let segments = 0; segments < 128 && index + 4 <= source.length; segments++) {
    const start = index;
    if (source[index++] !== 255) return reject();
    while (index < source.length && source[index] === 255) index++;
    if (index + 3 > source.length) return reject();
    const marker = source[index++];
    const length = source.readUInt16BE(index);
    const from = index + 2;
    const end = index + length;
    if (length < 2 || end > source.length - 2) return reject();
    index = end;
    if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) continue;
    if (marker === 0xdb) {
      if (end <= from || (end - from) % 65) return reject();
      for (let at = from; at < end; at += 65) {
        const id = source[at];
        if (id > 3 || source.subarray(at + 1, at + 65).includes(0)) return reject();
        quant |= 1 << id;
      }
    } else if (marker === 0xc4) {
      let at = from;
      while (at < end) {
        if (at + 17 > end) return reject();
        const id = source[at++];
        if ((id & 15) > 3 || id >> 4 > 1) return reject();
        let symbols = 0;
        let slots = 1;
        for (let depth = 0; depth < 16; depth++) {
          const n = source[at++];
          slots = slots * 2 - n;
          if (slots <= 0) return reject();
          symbols += n;
        }
        if (!symbols || symbols > 256 || at + symbols > end) return reject();
        for (let i = 0; i < symbols; i++) {
          const value = source[at + i];
          if (id < 16 ? value > 11 : (value & 15) > 10 ||
            (!(value & 15) && value !== 0 && value !== 0xf0)) return reject();
        }
        at += symbols;
        if (id < 16) dc |= 1 << id;
        else ac |= 1 << (id & 15);
      }
    } else if (marker === 0xc0) {
      if (frame || end - from < 6 || source[from] !== 8) return reject();
      const height = source.readUInt16BE(from + 1);
      const width = source.readUInt16BE(from + 3);
      const n = source[from + 5];
      if (!width || !height || height > sideLimit || width > sideLimit ||
          ![1, 3].includes(n) || end - from !== 6 + n * 3) return reject();
      frame = [];
      let blocks = 0;
      for (let i = 0; i < n; i++) {
        const at = from + 6 + i * 3;
        const id = source[at];
        const h = source[at + 1] >> 4;
        const v = source[at + 1] & 15;
        const q = source[at + 2];
        if (frame.some((component) => component.id === id) ||
            !h || h > 4 || !v || v > 4 || q > 3) return reject();
        blocks += h * v;
        frame.push({ id, q });
      }
      if (blocks > 10) return reject();
    } else if (marker === 0xdd) {
      if (length !== 4) return reject();
      restart = source.readUInt16BE(from);
    } else if (marker === 0xda) {
      if (!frame || end - from !== 4 + frame.length * 2 ||
          source[from] !== frame.length ||
          source[end - 3] !== 0 || source[end - 2] !== 63 || source[end - 1] !== 0)
        return reject();
      const scan = new Set();
      for (let i = 0; i < frame.length; i++) {
        const at = from + 1 + i * 2;
        const id = source[at];
        const component = frame.find((c) => c.id === id);
        const tables = source[at + 1];
        if (!component || scan.has(id) || !(quant & 1 << component.q) ||
            !(dc & 1 << (tables >> 4)) || !(ac & 1 << (tables & 15))) return reject();
        scan.add(id);
      }
      let at = end;
      let nextRestart = 0;
      while (at < source.length - 1) {
        const ff = source.indexOf(255, at);
        if (ff < 0 || ff >= source.length - 1) return reject();
        const following = source[ff + 1];
        if (following === 0 || (restart && following === 0xd0 + nextRestart)) {
          if (following) nextRestart = (nextRestart + 1) % 8;
          at = ff + 2;
          continue;
        }
        // The only non-stuffed, non-restart marker allowed here is the final EOI.
        if (following === 0xd9 && ff > end && ff === source.length - 2) {
          kept.push(source.subarray(start));
          const image = Buffer.concat(kept);
          if (image.length > byteLimit) return reject();
          return new Uint8Array(image.buffer, image.byteOffset, image.byteLength);
        }
        return reject();
      }
      return reject();
    } else return reject();
    kept.push(source.subarray(start, end));
  }
  return reject();
}


export async function preparePhotos(photos) {
  if (!Array.isArray(photos) || photos.length > 4)
    invalid("Choose up to four photos.");
  if (
    photos.length &&
    photos.filter((photo) => photo?.cover === true).length !== 1
  ) {
    invalid("Choose exactly one cover photo.");
  }
  const seen = new Set();
  return photos.map((photo) => {
    if (
      !photo ||
      typeof photo.label !== "string" ||
      typeof photo.cover !== "boolean"
    ) {
      invalid("Each photo needs a label and a cover selection.");
    }
    const label = photo.label.trim();
    if (!label || label.length > 80 || /[\u0000-\u001f\u007f]/u.test(label)) {
      invalid("Use a photo label of 1 to 80 printable characters.");
    }
    const cover = photo.cover;
    if (Object.hasOwn(photo, "id")) {
      if (
        typeof photo.id !== "string" ||
        !uuid.test(photo.id) ||
        Object.hasOwn(photo, "data") ||
        seen.has(photo.id.toLowerCase())
      ) {
        invalid("Choose distinct existing photos.");
      }
      seen.add(photo.id.toLowerCase());
      return { id: photo.id, label, cover };
    }
    return {
      id: crypto.randomUUID(),
      label,
      cover,
      bytes: cleanJpeg(photo.data),
    };
  });
}
