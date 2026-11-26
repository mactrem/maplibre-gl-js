import { chargeBytes, peekU8, readStr, readU8, readVarintU32 } from "./binary";
import { bitmapPopcount } from "./presence";
import { FM_BOOL, FM_FLOAT, FM_INT, HAS_EXPLICIT_COUNT, ST_DATA_NONE, ST_LEN_NESTED, ST_PRESENT, decodeBoolValues, decodeFloatValues, decodeStreamI8, decodeStreamI32, decodeStreamI64, decodeStreamU8, decodeStreamU32, decodeStreamU64, parseStream02, } from "./stream";
import { parseStrings02 } from "./strings";
const MAX_NESTED_DEPTH = 8;
const SHAPES_BIT = 0x40;
const NODE_COST = 64;
export function decodeScalarValues(cv, scratch = false, owned64 = false) {
    switch (cv.dt) {
        case 2:
            return { kind: "bool", values: decodeBoolValues(cv.s) };
        case 3:
            return { kind: "i8", values: decodeStreamI8(cv.s) };
        case 4:
            return { kind: "u8", values: decodeStreamU8(cv.s) };
        case 5:
            return { kind: "i32", values: decodeStreamI32(cv.s, scratch) };
        case 6:
            return { kind: "u32", values: decodeStreamU32(cv.s, scratch) };
        case 7:
            return { kind: "i64", values: decodeStreamI64(cv.s, owned64) };
        case 8:
            return { kind: "u64", values: decodeStreamU64(cv.s, owned64) };
        case 9:
            return { kind: "f32", values: decodeFloatValues(cv.s, true) };
        case 10:
            return { kind: "f64", values: decodeFloatValues(cv.s, false) };
    }
}
export function parseColumnValues02(r, dt, impliedCount) {
    if (impliedCount < 0 && (peekU8(r) & HAS_EXPLICIT_COUNT) === 0)
        throw new Error("explicit count");
    if (dt === 2)
        return { dt: 2, s: parseStream02(r, FM_BOOL, 4, ST_DATA_NONE, impliedCount) };
    if (dt >= 3 && dt <= 6)
        return { dt: dt, s: parseStream02(r, FM_INT, 4, ST_DATA_NONE, impliedCount) };
    if (dt === 7 || dt === 8)
        return { dt, s: parseStream02(r, FM_INT, 8, ST_DATA_NONE, impliedCount) };
    if (dt === 9 || dt === 10) {
        return { dt, s: parseStream02(r, FM_FLOAT, dt === 9 ? 4 : 8, ST_DATA_NONE, impliedCount) };
    }
    if (dt === 11)
        return { dt: 11, s: parseStrings02(r, impliedCount) };
    throw new Error("col type");
}
function reqExplicit(r, count) {
    if (count < 0 && (peekU8(r) & HAS_EXPLICIT_COUNT) === 0)
        throw new Error("nested explicit");
}
function parseNodeByte(b) {
    const high = b & 0xf0;
    const data = b & 0x0f;
    const pres = high & ~SHAPES_BIT;
    if ((pres !== 0 && pres !== 0x10) || data <= 1 || data > 14)
        throw new Error("node type");
    return { hasPres: pres === 0x10, shapes: (high & SHAPES_BIT) !== 0, data };
}
function parseRowShapes(r, width, rowsImplied) {
    reqExplicit(r, -1);
    const table = decodeBoolValues(parseStream02(r, FM_BOOL, 4, ST_PRESENT, -1));
    reqExplicit(r, -1);
    const ids = decodeStreamU32(parseStream02(r, FM_INT, 4, ST_DATA_NONE, -1), false);
    if (width === 0 || table.length % width !== 0)
        throw new Error("shapes tbl");
    const shapeCount = table.length / width;
    for (let i = 0; i < ids.length; i++)
        if (ids[i] >= shapeCount)
            throw new RangeError("shape id");
    if (rowsImplied >= 0 && ids.length !== rowsImplied)
        throw new Error("shape rows");
    return { table, width, ids };
}
function parseInterior(r, kind, presence, count, perRow, depth) {
    if (kind === 12) {
        const fieldCount = readVarintU32(r);
        if (fieldCount === 0)
            throw new Error("empty struct");
        if (r.e - r.p < fieldCount)
            throw new RangeError("struct eof");
        chargeBytes(fieldCount * NODE_COST);
        const shapes = perRow ? parseRowShapes(r, fieldCount, count) : null;
        const fields = new Array(fieldCount);
        for (let i = 0; i < fieldCount; i++) {
            let childCount = count;
            if (shapes !== null) {
                if (parseNodeByte(peekU8(r)).hasPres)
                    throw new Error("shaped child pres");
                if (count >= 0) {
                    childCount = 0;
                    for (let row = 0; row < shapes.ids.length; row++)
                        childCount += shapes.table[shapes.ids[row] * shapes.width + i];
                }
            }
            const field = parseNode(r, true, childCount, depth + 1);
            for (let j = 0; j < i; j++)
                if (fields[j].name === field.name)
                    throw new Error("dup field");
            fields[i] = field;
        }
        return { k: 12, presence, shapes, fields };
    }
    if (kind === 13) {
        if (perRow)
            throw new Error("shaped list");
        reqExplicit(r, count);
        const lengths = parseStream02(r, FM_INT, 4, ST_LEN_NESTED, count);
        return { k: 13, presence, lengths, element: parseNode(r, false, -1, depth + 1).node };
    }
    let keysRaw;
    let lengths = null;
    let shapes = null;
    if (perRow) {
        reqExplicit(r, -1);
        keysRaw = parseStrings02(r, -1);
        shapes = parseRowShapes(r, keysRaw.n, count);
    }
    else {
        reqExplicit(r, count);
        lengths = parseStream02(r, FM_INT, 4, ST_LEN_NESTED, count);
        reqExplicit(r, -1);
        keysRaw = parseStrings02(r, -1);
    }
    return { k: 14, presence, lengths, shapes, keysRaw, value: parseNode(r, false, -1, depth + 1).node };
}
function parseNode(r, named, parentCount, depth) {
    if (depth > MAX_NESTED_DEPTH)
        throw new Error("nested depth");
    chargeBytes(NODE_COST);
    const typ = parseNodeByte(readU8(r));
    const name = named ? readStr(r) : "";
    const nodeCount = typ.data === 13 || typ.data === 14 ? -1 : parentCount;
    let presence = null;
    if (typ.hasPres) {
        reqExplicit(r, nodeCount);
        presence = parseStream02(r, FM_BOOL, 4, ST_PRESENT, nodeCount);
    }
    const bodyCount = nodeCount < 0 ? -1 : presence !== null ? bitmapPopcount(presence.d, presence.n) : nodeCount;
    if (typ.data <= 11) {
        if (typ.shapes)
            throw new Error("shaped leaf");
        reqExplicit(r, bodyCount);
        return { name, node: { k: 0, presence, cv: parseColumnValues02(r, typ.data, bodyCount) } };
    }
    return { name, node: parseInterior(r, typ.data, presence, bodyCount, typ.shapes, depth) };
}
export function parseNested02(r, name, presenceBits, rootData, valueCount) {
    chargeBytes(NODE_COST);
    let perRow = false;
    if (r.p < r.e && peekU8(r) === SHAPES_BIT) {
        readU8(r);
        perRow = true;
    }
    return {
        name,
        presenceBits,
        valueCount,
        root: parseInterior(r, rootData, null, rootData === 12 ? valueCount : -1, perRow, 1),
    };
}
