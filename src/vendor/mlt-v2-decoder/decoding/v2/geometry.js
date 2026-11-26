import { EMPTY_I32, EMPTY_U32, allocU8, allocU32, checkScratchBytes } from "./binary";
import { NO_Z, ST_DATA_VERTEX, ST_LEN_GEOM, ST_LEN_TRIS, ST_OFF_TREE_CYC, ST_OFF_TREE_SYM, decodeStreamI32, decodeStreamU32 } from "./stream";
export const GEOM_MESH = 6;
const MAX_RETAINED_TREE_WORDS = 262144;
let sharedTreeSizes = new Int32Array(1024);
let sharedTreeFrames = new Int32Array(4096);
function decodeTrees(symbols, cycles) {
    const triangles = symbols.length;
    if (triangles === 0) {
        if (cycles.length !== 0)
            throw new Error("cycles");
        return EMPTY_U32;
    }
    if (symbols[triangles - 1] !== 0)
        throw new Error("tree symbols");
    const sizeWords = triangles + 1;
    const frameWords = (triangles + 2) << 2;
    checkScratchBytes((sizeWords + frameWords) * 4);
    let sizes;
    if (sizeWords <= sharedTreeSizes.length) {
        sizes = sharedTreeSizes;
        sizes[triangles] = 0;
    }
    else {
        sizes = new Int32Array(sizeWords);
        if (sizeWords <= MAX_RETAINED_TREE_WORDS)
            sharedTreeSizes = sizes;
    }
    let frames;
    if (frameWords <= sharedTreeFrames.length) {
        frames = sharedTreeFrames;
    }
    else {
        frames = new Int32Array(frameWords);
        if (frameWords <= MAX_RETAINED_TREE_WORDS)
            sharedTreeFrames = frames;
    }
    sizes[triangles - 1] = 4;
    let prevSz = 1;
    let bad = 0;
    for (let node = triangles - 2; node >= 0; node--) {
        const sym = symbols[node];
        bad |= sym >>> 2;
        const hasLeft = sym & 1;
        const hasRight = (sym >>> 1) & 1;
        const leftSize = prevSz & -hasLeft;
        const rightEntry = sizes[node + 1 + leftSize] >>> 2;
        bad |= hasRight & ((rightEntry - 1) >>> 31);
        prevSz = 1 + leftSize + (rightEntry & -hasRight);
        sizes[node] = (prevSz << 2) | sym;
    }
    if (bad !== 0)
        throw new Error("tree symbols");
    const out = allocU32(triangles * 3);
    let outPos = 0;
    let root = 0;
    let cyclePos = 0;
    while (root < triangles) {
        let cur = sizes[root];
        const treeSize = cur >>> 2;
        const nextCyclePos = cyclePos + 2 + treeSize;
        if (nextCyclePos > cycles.length)
            throw new Error("cycles eof");
        frames[0] = cycles[cyclePos];
        frames[1] = cycles[cyclePos + 1];
        frames[2] = 0;
        const apexBase = cyclePos + 2;
        const treeEnd = root + treeSize;
        let sp = 4;
        for (let node = root; node < treeEnd; node++) {
            sp -= 4;
            const from = frames[sp];
            const to = frames[sp + 1];
            const firstApex = frames[sp + 2];
            const next = sizes[node + 1];
            const sym = cur & 3;
            cur = next;
            const hasLeft = sym & 1;
            const hasRight = sym >>> 1;
            const leftSize = (next >>> 2) & -hasLeft;
            const apex = cycles[apexBase + firstApex + leftSize];
            out[outPos++] = from;
            out[outPos++] = to;
            out[outPos++] = apex;
            frames[sp] = from;
            frames[sp + 1] = apex;
            frames[sp + 2] = firstApex + leftSize + 1;
            sp += hasRight << 2;
            frames[sp] = apex;
            frames[sp + 1] = to;
            frames[sp + 2] = firstApex;
            sp += hasLeft << 2;
        }
        root = treeEnd;
        cyclePos = nextCyclePos;
    }
    if (cyclePos !== cycles.length)
        throw new Error("cycles trailing");
    return out;
}
function buildOffsets(lengths) {
    const offsets = allocU32(lengths.length + 1);
    let total = 0;
    for (let i = 0; i < lengths.length; i++) {
        total += lengths[i];
        if (total > 0xffffffff)
            throw new RangeError("overflow");
        offsets[i + 1] = total;
    }
    return offsets;
}
export function vertexIndexAt(geometry, f) {
    return geometry.geometryOffsets ? geometry.geometryOffsets[f] : f;
}
export function decodeMeshGeometry02(featureCount, items) {
    const types = allocU8(featureCount).fill(GEOM_MESH);
    let geoLengths;
    let triLengths;
    let treeSymbols;
    let treeCycles;
    let vertexStream = null;
    for (const s of items) {
        if (s.t === ST_DATA_VERTEX)
            vertexStream = s;
        else if (s.t === ST_OFF_TREE_SYM)
            treeSymbols = decodeStreamU32(s, true);
        else if (s.t === ST_OFF_TREE_CYC)
            treeCycles = decodeStreamU32(s, true);
        else if (s.t === ST_LEN_GEOM)
            geoLengths = decodeStreamU32(s, true);
        else if (s.t === ST_LEN_TRIS)
            triLengths = decodeStreamU32(s, true);
        else
            throw new Error("geom st");
    }
    const zStep = vertexStream?.zStep ?? NO_Z;
    const heightMode = vertexStream?.heightMode ?? 0;
    if (zStep === NO_Z || (geoLengths?.length ?? 0) !== featureCount) {
        throw new Error("mesh geom");
    }
    const indexBuffer = treeSymbols && treeCycles ? decodeTrees(treeSymbols, treeCycles) : undefined;
    const geometryOffsets = buildOffsets(geoLengths);
    const vertices = vertexStream ? decodeStreamI32(vertexStream, false) : EMPTY_I32;
    const triangleOffsets = triLengths !== undefined ? buildOffsets(triLengths) : undefined;
    if (treeCycles && indexBuffer) {
        if ((triangleOffsets?.[triangleOffsets.length - 1] ?? 0) !== indexBuffer.length / 3) {
            throw new Error("tri count");
        }
        const rawVertCount = vertices.length / 3;
        for (let i = 0; i < treeCycles.length; i++) {
            if (treeCycles[i] >= rawVertCount)
                throw new RangeError("tcyc vtx");
        }
    }
    const triOff = triangleOffsets ?? new Uint32Array([0]);
    const indices = indexBuffer ?? EMPTY_U32;
    if ((geometryOffsets[geometryOffsets.length - 1] ?? 0) !== vertices.length / 3 || triOff.length !== geometryOffsets.length) {
        throw new Error("mesh len");
    }
    for (let f = 0; f < featureCount; f++) {
        const v0 = geometryOffsets[f];
        const v1 = geometryOffsets[f + 1];
        const lo = triOff[f] * 3;
        const hi = triOff[f + 1] * 3;
        if (hi > indices.length)
            throw new Error("mesh idx");
        for (let k = lo; k < hi; k++) {
            if (indices[k] < v0 || indices[k] >= v1)
                throw new RangeError("mesh oob");
        }
    }
    return {
        types,
        layout: "meshes",
        meshes: true,
        dimension: 3,
        vertices,
        geometryOffsets,
        ...(triangleOffsets ? { triangleOffsets } : {}),
        ...(indexBuffer ? { indexBuffer } : {}),
        zStep,
        heightMode: heightMode === 1 ? "relativeToGround" : "absolute",
    };
}
