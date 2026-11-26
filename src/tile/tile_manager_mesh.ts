import {OverscaledTileID} from './tile_id.ts';
import {MeshBucket} from '../data/bucket/mesh_bucket.ts';

import type {StyleLayer} from '../style/style_layer.ts';
import type {TileCache} from './tile_cache.ts';

/** Byte budget for out-of-view mesh buffers to avoid exhausting mobile WebGL memory. */
export const MESH_CACHE_BYTES: number = 32 * 1024 * 1024;

/** Evicts the oldest tiles from `cache` once total {@link MeshBucket} buffer size exceeds {@link MESH_CACHE_BYTES}. */
export function trimMeshTileCache(cache: TileCache): void {
    let bytes = 0;
    for (let i = cache.order.length - 1; i >= 0; i--) {
        const {buckets} = cache.getByKey(cache.order[i]);
        for (const id in buckets) {
            if (buckets[id] instanceof MeshBucket) bytes += buckets[id].byteLength();
        }
        if (bytes <= MESH_CACHE_BYTES) continue;
        const savedMax = cache.max;
        cache.setMaxSize(cache.order.length - 1 - i);
        cache.max = savedMax;
        return;
    }
}

/**
 * Returns whether any visible `mesh` layer draws `sourceId`. Whole-building meshes are anchored to a single
 * tile and extend into neighbours, so mesh sources disable overscaled tile slicing past `maxzoom`.
 */
export function drawsMeshes(layers: Record<string, StyleLayer> | undefined, sourceId: string, zoom: number): boolean {
    for (const id in layers) {
        const layer = layers[id];
        if (layer.type === 'mesh' && layer.source === sourceId && !layer.isHidden(zoom)) return true;
    }
    return false;
}

/**
 * Expands `tileIDs` with the 8-connected neighbours of tiles at the finest zoom level, omitting any
 * neighbour already covered by a coarser tile in `tileIDs`.
 */
export function withNeighbourTiles(tileIDs: OverscaledTileID[]): OverscaledTileID[] {
    if (tileIDs.length === 0) return tileIDs;

    let finestZoom = -Infinity;
    const present = new Set<string>();
    for (const {overscaledZ, key} of tileIDs) {
        if (overscaledZ > finestZoom) finestZoom = overscaledZ;
        present.add(key);
    }

    const coarserZooms: number[] = [];
    for (const {overscaledZ} of tileIDs) {
        if (overscaledZ < finestZoom && !coarserZooms.includes(overscaledZ)) coarserZooms.push(overscaledZ);
    }

    const result = tileIDs.slice();
    for (const {overscaledZ, wrap, canonical: {z, x, y}} of tileIDs) {
        if (overscaledZ !== finestZoom) continue;

        const tiles = 2 ** z;
        for (let dy = -1; dy <= 1; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= tiles) continue;
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                const neighbour = new OverscaledTileID(overscaledZ, wrap + Math.floor(nx / tiles), z, (nx + tiles) % tiles, ny);
                if (present.has(neighbour.key) || coarserZooms.some((zoom) => present.has(neighbour.calculateScaledKey(zoom, true)))) continue;

                present.add(neighbour.key);
                result.push(neighbour);
            }
        }
    }
    return result;
}
