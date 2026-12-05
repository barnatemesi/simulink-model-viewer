// Minimal ZIP reader (stored + deflate) using the platform DecompressionStream.
// Works in browsers and in Node 18+. No dependencies.
(function (SLX) {
  'use strict';

  async function inflateRaw(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /**
   * @param {ArrayBuffer} buffer
   * @returns {Map<string, {size:number, bytes:()=>Promise<Uint8Array>, text:()=>Promise<string>}>}
   */
  SLX.readZip = function (buffer) {
    const u8 = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    const n = u8.length;

    // End-of-central-directory record: scan backwards for its signature.
    let eocd = -1;
    for (let i = n - 22; i >= Math.max(0, n - 22 - 65535); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Not a ZIP archive (no end-of-central-directory record).');

    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const utf8 = new TextDecoder('utf-8');
    const entries = new Map();

    for (let k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Corrupt ZIP central directory.');
      const method = dv.getUint16(p + 10, true);
      const compSize = dv.getUint32(p + 20, true);
      const size = dv.getUint32(p + 24, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const localOff = dv.getUint32(p + 42, true);
      const name = utf8.decode(u8.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;

      const bytes = async () => {
        const ln = dv.getUint16(localOff + 26, true);
        const le = dv.getUint16(localOff + 28, true);
        const start = localOff + 30 + ln + le;
        const raw = u8.subarray(start, start + compSize);
        if (method === 0) return raw;
        if (method === 8) return inflateRaw(raw);
        throw new Error('Unsupported ZIP compression method ' + method + ' for ' + name);
      };
      entries.set(name, { size, bytes, text: async () => utf8.decode(await bytes()) });
    }
    return entries;
  };
})(globalThis.SLX = globalThis.SLX || {});
