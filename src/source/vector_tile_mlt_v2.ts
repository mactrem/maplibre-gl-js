import {decodeTileColumns, isMeshes, type MltColumnLayer, type MltMValueColumn} from '../vendor/mlt-v2-decoder/columns.js';
import {MLTVectorTile} from './vector_tile_mlt.ts';
import {MLTMeshLayer, isPresent} from './vector_tile_mlt_mesh.ts';
import {registerMeshBucketPopulator} from '../data/bucket/mesh_bucket.ts';
import {DEFAULT_COLOR, populateMeshBucket} from '../data/bucket/mesh_packing.ts';
import {warnOnce} from '../util/util.ts';

import type {VectorTileLike} from '@maplibre/vt-pbf';

registerMeshBucketPopulator(populateMeshBucket);

const MLT_V2_TAG = 2;

type MltFrame = {start: number; end: number; tag: number};

/** Decodes an MLT tile's v1 layers via `@maplibre/mlt` and its v2 `Meshes` layers via the v2 column decoder. */
export function decodeMltTile(data: ArrayBuffer): VectorTileLike {
    const bytes = new Uint8Array(data);
    const frames = mltFrames(bytes);
    let hasV1 = false;
    let hasV2 = false;
    for (const {tag} of frames) {
        if (tag === MLT_V2_TAG) hasV2 = true;
        else hasV1 = true;
    }
    if (!hasV2) return new MLTVectorTile(data);

    const tile: VectorTileLike = hasV1 ? new MLTVectorTile(concatFrames(bytes, frames.filter(({tag}) => tag !== MLT_V2_TAG))) : {layers: {}};
    for (const columns of decodeTileColumns(bytes).layers) {
        const layer = meshLayerOf(columns);
        if (layer) tile.layers[columns.name] = layer;
    }
    return tile;
}

/** Extracts v1 tile bytes and lightweight `MLTMeshLayer` footprints for the main thread, or `undefined` if there are no mesh layers. */
export function meshTileForMainThread(data: ArrayBufferLike, tile: VectorTileLike): {rawTileData: ArrayBuffer; meshLayers: Record<string, MLTMeshLayer>} | undefined {
    let meshLayers: Record<string, MLTMeshLayer> | undefined;
    for (const name in tile.layers) {
        const layer = tile.layers[name];
        if (layer instanceof MLTMeshLayer) (meshLayers ??= {})[name] = layer;
    }
    if (!meshLayers) return undefined;
    const bytes = new Uint8Array(data);
    return {rawTileData: concatFrames(bytes, mltFrames(bytes).filter(({tag}) => tag !== MLT_V2_TAG)), meshLayers};
}

/** Converts decoded `columns` into an {@link MLTMeshLayer}, or returns `undefined` if unsupported. */
export function meshLayerOf(columns: MltColumnLayer): MLTMeshLayer | undefined {
    const {name, featureCount, geometry} = columns;
    if (!isMeshes(geometry) || !geometry.indexBuffer || !geometry.geometryOffsets || !geometry.triangleOffsets) {
        warnOnce(`MLT layer "${name}" is left out: of the MLT v2 layouts, only Meshes is drawn.`);
        return undefined;
    }
    if (geometry.dimension !== 3 || geometry.heightMode !== 'relativeToGround') {
        warnOnce(`MLT layer "${name}" is left out: a mesh is drawn only with heights above the ground.`);
        return undefined;
    }
    if (featureCount === 0) return undefined;

    const {vertices, geometryOffsets, triangleOffsets, indexBuffer} = geometry;
    const color = columns.mValues.find((column) => column.name === 'color');
    const part = columns.mValues.find((column) => column.name === 'part');
    const hasParts = part && 'codes' in part;
    return new MLTMeshLayer(columns, geometry.zStep, footprintsOf(vertices, geometryOffsets, featureCount), {
        vertices,
        indices: indexBuffer,
        vertexOffsets: geometryOffsets,
        triangleOffsets,
        colors: color && holdsNumbers(color) ? valuesPerTriangle(columns, color, color.values, DEFAULT_COLOR) : undefined,
        parts: hasParts ? valuesPerTriangle(columns, part, part.codes, part.dictionary.length) : undefined,
        partNames: hasParts ? part.dictionary : []
    });
}

function footprintsOf(vertices: Int32Array, vertexOffsets: Uint32Array, featureCount: number): Int32Array {
    const footprints = new Int32Array(featureCount * 10);
    for (let f = 0; f < featureCount; f++) {
        const o = f * 10;
        const start = vertexOffsets[f] * 3;
        const end = vertexOffsets[f + 1] * 3;
        if (start >= end) {
            footprints[o] = 1;
            continue;
        }
        let minX = vertices[start];
        let maxX = minX;
        let minY = vertices[start + 1];
        let maxY = minY;
        let minZ = vertices[start + 2];
        let maxZ = minZ;
        let minSum = minX + minY;
        let maxSum = minSum;
        let minDiff = minX - minY;
        let maxDiff = minDiff;
        for (let i = start + 3; i < end; i += 3) {
            const x = vertices[i];
            const y = vertices[i + 1];
            const z = vertices[i + 2];
            const sum = x + y;
            const diff = x - y;
            if (x < minX) minX = x; else if (x > maxX) maxX = x;
            if (y < minY) minY = y; else if (y > maxY) maxY = y;
            if (sum < minSum) minSum = sum; else if (sum > maxSum) maxSum = sum;
            if (diff < minDiff) minDiff = diff; else if (diff > maxDiff) maxDiff = diff;
            if (z < minZ) minZ = z; else if (z > maxZ) maxZ = z;
        }
        footprints[o] = minX;
        footprints[o + 1] = minY;
        footprints[o + 2] = maxX;
        footprints[o + 3] = maxY;
        footprints[o + 4] = minSum;
        footprints[o + 5] = maxSum;
        footprints[o + 6] = minDiff;
        footprints[o + 7] = maxDiff;
        footprints[o + 8] = minZ;
        footprints[o + 9] = maxZ;
    }
    return footprints;
}

function valuesPerTriangle(columns: MltColumnLayer, column: MltMValueColumn, values: ArrayLike<number>, fallback: number): ArrayLike<number> {
    if (column.scope === 'triangle' && !column.present) return values;

    const {geometryOffsets, triangleOffsets, indexBuffer} = columns.geometry;
    const perTriangle = new Uint32Array(indexBuffer.length / 3).fill(fallback);
    const byTriangle = column.scope === 'triangle';
    for (let f = 0; f < columns.featureCount; f++) {
        if (!isPresent(column.present, f)) continue;
        const first = column.offsets[f];
        const startT = triangleOffsets[f];
        const endT = triangleOffsets[f + 1];
        if (byTriangle) {
            for (let t = startT; t < endT; t++) perTriangle[t] = values[first + t - startT];
            continue;
        }
        const startV = geometryOffsets[f];
        for (let t = startT; t < endT; t++) perTriangle[t] = values[first + indexBuffer[t * 3] - startV];
    }
    return perTriangle;
}

function holdsNumbers(column: MltMValueColumn): column is Extract<MltMValueColumn, {values: ArrayLike<number>}> {
    return column.kind !== 'str' && column.kind !== 'strDict' && column.kind !== 'i64' && column.kind !== 'u64';
}

function mltFrames(bytes: Uint8Array): MltFrame[] {
    const frames: MltFrame[] = [];
    let offset = 0;
    while (offset < bytes.length) {
        let length = 0;
        let i = 0;
        let byte: number;
        do {
            byte = bytes[offset + i];
            length += (byte & 0x7f) * 2 ** (7 * i++);
        } while (byte & 0x80 && i < 5);
        const body = offset + i;
        if (length === 0 || body + length > bytes.length) return [];
        frames.push({start: offset, end: body + length, tag: bytes[body]});
        offset = body + length;
    }
    return frames;
}

function concatFrames(bytes: Uint8Array, frames: MltFrame[]): ArrayBuffer {
    let total = 0;
    for (const {start, end} of frames) total += end - start;
    const result = new Uint8Array(total);
    let offset = 0;
    for (const {start, end} of frames) {
        result.set(bytes.subarray(start, end), offset);
        offset += end - start;
    }
    return result.buffer;
}
