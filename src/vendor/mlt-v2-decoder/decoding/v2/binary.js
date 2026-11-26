const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
export const IS_LE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
export const DEFAULT_MAX_BYTES = 67108864;
export const EMPTY_U32 = new Uint32Array(0);
export const EMPTY_I32 = new Int32Array(0);
let budgetLeft = DEFAULT_MAX_BYTES;
export function resetBudget(maxBytes = DEFAULT_MAX_BYTES) {
    if (maxBytes !== Number.POSITIVE_INFINITY && (!Number.isFinite(maxBytes) || maxBytes < 0)) {
        throw new RangeError("maxBytes must be a non-negative number or Infinity");
    }
    budgetLeft = maxBytes;
}
export function checkScratchBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0 || bytes > budgetLeft) {
        throw new RangeError("memory limit exceeded");
    }
}
export function chargeBytes(bytes) {
    checkScratchBytes(bytes);
    budgetLeft -= bytes;
}
export function allocTyped(Ctor, n) {
    chargeBytes(n * Ctor.BYTES_PER_ELEMENT);
    return new Ctor(n);
}
export const allocU8 = (n) => allocTyped(Uint8Array, n);
export const allocI8 = (n) => allocTyped(Int8Array, n);
export const allocU32 = (n) => allocTyped(Uint32Array, n);
export const allocI32 = (n) => allocTyped(Int32Array, n);
export const allocF32 = (n) => allocTyped(Float32Array, n);
export const allocF64 = (n) => allocTyped(Float64Array, n);
export const allocU64 = (n) => allocTyped(BigUint64Array, n);
export const allocI64 = (n) => allocTyped(BigInt64Array, n);
export function allocArray(n, bytesPerSlot = 8) {
    chargeBytes(n * bytesPerSlot);
    return new Array(n);
}
export function scratchU32(n) {
    checkScratchBytes(n * 4);
    return new Uint32Array(n);
}
export function scratchU64(n) {
    checkScratchBytes(n * 8);
    return new BigUint64Array(n);
}
export const cursor = (b, p = 0, e = b.length) => ({ b, p, e });
export function peekU8(r) {
    if (r.p >= r.e)
        throw new RangeError("eof");
    return r.b[r.p];
}
export function readU8(r) {
    if (r.p >= r.e)
        throw new RangeError("eof");
    return r.b[r.p++];
}
export function readBytes(r, n) {
    const q = r.p + n;
    if (!Number.isInteger(n) || n < 0 || q > r.e)
        throw new RangeError("eof");
    const out = r.b.subarray(r.p, q);
    r.p = q;
    return out;
}
export function subCursor(r, n) {
    const p = r.p;
    readBytes(r, n);
    return { b: r.b, p, e: r.p };
}
export function setOwnProp(obj, key, value) {
    if (key === "__proto__") {
        Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
    }
    else {
        obj[key] = value;
    }
}
export const decodeUtf8 = (bytes) => (bytes.length === 0 ? "" : utf8.decode(bytes));
export const readStr = (r) => decodeUtf8(readBytes(r, readVarintU32(r)));
export function readVarintU32(r) {
    let v = 0;
    let s = 0;
    while (true) {
        const c = readU8(r);
        if (s === 28 && c >= 16)
            throw new RangeError("overflow");
        v |= (c & 127) << s;
        if (c < 128) {
            if (s > 0 && c === 0)
                throw new Error("varint");
            return v >>> 0;
        }
        s += 7;
    }
}
export function readVarintU64(r) {
    const c0 = readU8(r);
    if (c0 < 128)
        return BigInt(c0);
    let lo = c0 & 127;
    const c1 = readU8(r);
    lo |= (c1 & 127) << 7;
    if (c1 < 128) {
        if (c1 === 0)
            throw new Error("varint");
        return BigInt(lo);
    }
    const c2 = readU8(r);
    lo |= (c2 & 127) << 14;
    if (c2 < 128) {
        if (c2 === 0)
            throw new Error("varint");
        return BigInt(lo);
    }
    const c3 = readU8(r);
    lo |= (c3 & 127) << 21;
    if (c3 < 128) {
        if (c3 === 0)
            throw new Error("varint");
        return BigInt(lo);
    }
    let v = BigInt(lo);
    let s = 28n;
    while (true) {
        const c = readU8(r);
        if (s === 63n && c > 1)
            throw new RangeError("overflow");
        v |= BigInt(c & 127) << s;
        if (c < 128) {
            if (c === 0)
                throw new Error("varint");
            return v;
        }
        s += 7n;
    }
}
export function decodeVarintU32Into(bytes, count, out) {
    const r = cursor(bytes);
    for (let i = 0; i < count; i++)
        out[i] = readVarintU32(r);
    return out;
}
export function decodeVarintU32sAll(bytes) {
    const out = scratchU32(bytes.length);
    const r = cursor(bytes);
    let n = 0;
    while (r.p < r.e)
        out[n++] = readVarintU32(r);
    return out.subarray(0, n);
}
export function decodeVarintU64Into(bytes, count, out) {
    const r = cursor(bytes);
    for (let i = 0; i < count; i++)
        out[i] = readVarintU64(r);
    return out;
}
export function decodeVarintU64sAll(bytes) {
    const out = scratchU64(bytes.length);
    const r = cursor(bytes);
    let n = 0;
    while (r.p < r.e)
        out[n++] = readVarintU64(r);
    return out.subarray(0, n);
}
export function copyLittleEndian(Ctor, bytes, count, out) {
    const bpe = Ctor.BYTES_PER_ELEMENT;
    if (bytes.length !== count * bpe)
        throw new Error("raw size");
    if (count === 0)
        return out;
    if (IS_LE && bytes.byteOffset % bpe === 0) {
        out.set(new Ctor(bytes.buffer, bytes.byteOffset, count));
        return out;
    }
    const copy = new Uint8Array(count * bpe);
    if (IS_LE) {
        copy.set(bytes);
    }
    else {
        for (let i = 0; i < count; i++) {
            for (let b = 0; b < bpe; b++)
                copy[i * bpe + b] = bytes[i * bpe + (bpe - 1 - b)];
        }
    }
    out.set(new Ctor(copy.buffer, 0, count));
    return out;
}
export function decodeRleInterleavedU32(data, total, out) {
    if ((data.length & 1) !== 0)
        throw new Error("rle odd");
    let pos = 0;
    for (let i = 0; i < data.length; i += 2) {
        const len = data[i];
        if (len > total - pos)
            throw new Error("rle overflow");
        out.fill(data[i + 1], pos, pos + len);
        pos += len;
    }
    if (pos !== total)
        throw new Error("rle sum");
    return out;
}
export function decodeRleInterleavedU64(data, total, out) {
    if ((data.length & 1) !== 0)
        throw new Error("rle odd");
    let pos = 0;
    const maxRem = BigInt(total);
    for (let i = 0; i < data.length; i += 2) {
        if (data[i] > maxRem - BigInt(pos))
            throw new Error("rle overflow");
        const len = Number(data[i]);
        out.fill(data[i + 1], pos, pos + len);
        pos += len;
    }
    if (pos !== total)
        throw new Error("rle sum");
    return out;
}
export const asI32 = (buf) => new Int32Array(buf.buffer, buf.byteOffset, buf.length);
export const asI64 = (buf) => new BigInt64Array(buf.buffer, buf.byteOffset, buf.length);
export function zigzagI32InPlace(buf) {
    const out = asI32(buf);
    for (let i = 0; i < out.length; i++)
        out[i] = (out[i] >>> 1) ^ -(out[i] & 1);
    return out;
}
export function zigzagDelta32InPlace(buf) {
    const i32 = asI32(buf);
    let v = 0;
    for (let i = 0; i < i32.length; i++) {
        v = (v + ((i32[i] >>> 1) ^ -(i32[i] & 1))) | 0;
        i32[i] = v;
    }
    return buf;
}
export function cwDeltaVecInPlace(buf, dim) {
    if (buf.length % dim !== 0)
        throw new Error("vec len");
    const out = asI32(buf);
    const v = [0, 0, 0];
    for (let i = 0; i < out.length; i += dim) {
        for (let c = 0; c < dim; c++) {
            v[c] = (v[c] + ((out[i + c] >>> 1) ^ -(out[i + c] & 1))) | 0;
            out[i + c] = v[c];
        }
    }
    return out;
}
export function zigzagI64InPlace(buf) {
    const out = asI64(buf);
    for (let i = 0; i < buf.length; i++)
        out[i] = (buf[i] >> 1n) ^ -(buf[i] & 1n);
    return out;
}
const I64_MIN = -0x8000000000000000n;
const I64_MAX = 0x7fffffffffffffffn;
export function zigzagDelta64InPlace(buf) {
    let v = 0n;
    for (let i = 0; i < buf.length; i++) {
        const u = buf[i];
        v += (u >> 1n) ^ -(u & 1n);
        if (v < I64_MIN || v > I64_MAX)
            v = BigInt.asIntN(64, v);
        buf[i] = v >= 0n ? v : BigInt.asUintN(64, v);
    }
    return buf;
}
export function deinterleaveU64(word) {
    let x = 0;
    let y = 0;
    let bit = 0;
    while (word > 0n) {
        x |= Number(word & 1n) << bit;
        y |= Number((word >> 1n) & 1n) << bit;
        word >>= 2n;
        bit++;
    }
    return [x >>> 0, y >>> 0];
}
