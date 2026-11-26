import Point from '@mapbox/point-geometry';
import {register} from '../util/web_worker_transfer.ts';

import type {MltColumnLayer, MltIdColumn, MltPropertyColumn} from '../vendor/mlt-v2-decoder/columns.js';
import type {VectorTileFeatureLike, VectorTileLayerLike} from '@maplibre/vt-pbf';

export type MeshColumns = {
    vertices: Int32Array;
    indices: Uint32Array;
    vertexOffsets: Uint32Array;
    triangleOffsets: Uint32Array;
    colors?: ArrayLike<number>;
    parts?: ArrayLike<number>;
    partNames: readonly string[];
};

/**
 * A `Meshes` layer of an MLT tile, exposing octagon footprints and `render_height` / `render_min_height`
 * properties for filtering and queries while keeping triangle buffers (`meshes`) in the worker.
 */
export class MLTMeshLayer implements VectorTileLayerLike {
    readonly version = 2;
    readonly name: string;
    readonly extent: number;
    readonly length: number;
    readonly ids?: MltIdColumn;
    readonly properties: MltColumnLayer['properties'];
    /** Ten `Int32` values per feature: `[minX, minY, maxX, maxY, minSum, maxSum, minDiff, maxDiff, minZ, maxZ]`, with `minX > maxX` when empty. */
    readonly footprints: Int32Array;
    readonly zScale: number;
    readonly meshes: MeshColumns;

    constructor(columns: MltColumnLayer, zStep: number, footprints: Int32Array, meshes: MeshColumns) {
        this.name = columns.name;
        this.extent = columns.extent;
        this.length = columns.featureCount;
        this.ids = columns.ids;
        this.properties = columns.properties;
        this.footprints = footprints;
        this.zScale = 10 ** zStep;
        this.meshes = meshes;
    }

    feature(i: number): MLTMeshFeature {
        return new MLTMeshFeature(this, i);
    }
}

register('MLTMeshLayer', MLTMeshLayer, {omit: ['meshes'], shallow: ['ids', 'properties', 'footprints']});

export class MLTMeshFeature implements VectorTileFeatureLike {
    readonly type = 3;
    readonly extent: number;
    readonly id: number | undefined;
    readonly layer: MLTMeshLayer;
    readonly index: number;
    private _properties?: Record<string, number | string | boolean>;

    constructor(layer: MLTMeshLayer, index: number) {
        const {ids} = layer;
        this.layer = layer;
        this.index = index;
        this.extent = layer.extent;
        this.id = ids && isPresent(ids.present, index) ? Number(ids.values[index]) : undefined;
    }

    get properties(): Record<string, number | string | boolean> {
        if (this._properties) return this._properties;
        const {properties, footprints, zScale} = this.layer;
        const index = this.index;
        const out: Record<string, number | string | boolean> = {};
        for (const column of properties) {
            if (isPresent(column.present, index)) out[column.name] = propertyValue(column, index);
        }
        out.render_height = Math.round(footprints[index * 10 + 9] * zScale * 100) / 100;
        out.render_min_height = Math.round(footprints[index * 10 + 8] * zScale * 100) / 100;
        this._properties = out;
        return out;
    }

    /** Returns the clockwise 45-degree bounding octagon of the mesh in layer tile units. */
    loadGeometry(): Point[][] {
        const f = this.layer.footprints;
        const o = this.index * 10;
        const minX = f[o];
        const maxX = f[o + 2];
        if (minX > maxX) return [];
        const minY = f[o + 1];
        const maxY = f[o + 3];
        const minSum = f[o + 4];
        const maxSum = f[o + 5];
        const minDiff = f[o + 6];
        const maxDiff = f[o + 7];
        const ring: Point[] = [];
        const pushCorner = (x: number, y: number) => {
            const last = ring[ring.length - 1];
            if (last?.x !== x || last.y !== y) ring.push(new Point(x, y));
        };
        pushCorner(minSum - minY, minY);
        pushCorner(maxDiff + minY, minY);
        pushCorner(maxX, maxX - maxDiff);
        pushCorner(maxX, maxSum - maxX);
        pushCorner(maxSum - maxY, maxY);
        pushCorner(minDiff + maxY, maxY);
        pushCorner(minX, minX - minDiff);
        pushCorner(minX, minSum - minX);
        pushCorner(minSum - minY, minY);
        return [ring];
    }
}

function propertyValue(column: MltPropertyColumn, index: number): number | string | boolean {
    if (column.kind === 'bool') return column.values[index] !== 0;
    if (column.kind === 'strDict') return column.dictionary[column.codes[index]];
    const value = column.values[index];
    return typeof value === 'bigint' ? Number(value) : value;
}

export function isPresent(present: Uint8Array | undefined, index: number): boolean {
    return !present || ((present[index >> 3] >> (index & 7)) & 1) === 1;
}
