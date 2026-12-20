/** Minimal DER encoding for ECDSA signatures, which is the format Bitcoin uses on the wire. */

function encodeInteger(bytes: Uint8Array): Uint8Array {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start++;
  let body = bytes.slice(start);
  if (((body[0] ?? 0) & 0x80) !== 0) {
    const padded = new Uint8Array(body.length + 1);
    padded.set(body, 1);
    body = padded;
  }
  const out = new Uint8Array(2 + body.length);
  out[0] = 0x02;
  out[1] = body.length;
  out.set(body, 2);
  return out;
}

export function derEncodeSignature(compact: Uint8Array): Uint8Array {
  if (compact.length !== 64) throw new Error('expected a 64-byte compact signature');
  const r = encodeInteger(compact.slice(0, 32));
  const s = encodeInteger(compact.slice(32));
  const out = new Uint8Array(2 + r.length + s.length);
  out[0] = 0x30;
  out[1] = r.length + s.length;
  out.set(r, 2);
  out.set(s, 2 + r.length);
  return out;
}

export function derDecodeSignature(der: Uint8Array): Uint8Array {
  if (der[0] !== 0x30) throw new Error('not a DER sequence');
  if (der[1] !== der.length - 2) throw new Error('DER length mismatch');
  let offset = 2;
  const readInt = (): Uint8Array => {
    if (der[offset] !== 0x02) throw new Error('expected a DER integer');
    const len = der[offset + 1] ?? 0;
    const value = der.slice(offset + 2, offset + 2 + len);
    offset += 2 + len;
    let start = 0;
    while (start < value.length - 1 && value[start] === 0) start++;
    const trimmed = value.slice(start);
    if (trimmed.length > 32) throw new Error('DER integer too large');
    const out = new Uint8Array(32);
    out.set(trimmed, 32 - trimmed.length);
    return out;
  };
  const r = readInt();
  const s = readInt();
  const out = new Uint8Array(64);
  out.set(r, 0);
  out.set(s, 32);
  return out;
}
