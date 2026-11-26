import {describe, expect, test} from 'vitest';
import {MESH_CACHE_BYTES, drawsMeshes, trimMeshTileCache, withNeighbourTiles} from './tile_manager_mesh.ts';
import {OverscaledTileID} from './tile_id.ts';
import {TileCache} from './tile_cache.ts';
import {Tile} from './tile.ts';
import {MeshBucket} from '../data/bucket/mesh_bucket.ts';
import {createStyleLayer} from '../style/create_style_layer.ts';

import type {StyleLayer} from '../style/style_layer.ts';
import type {MeshStyleLayer} from '../style/style_layer/mesh_style_layer.ts';

describe('withNeighbourTiles', () => {
    test('adds the tiles around each tile once, across the antimeridian into the next copy of the world and short of the poles', () => {
        const corner = new OverscaledTileID(2, 0, 2, 0, 0);
        const east = new OverscaledTileID(2, 0, 2, 1, 0);

        const tiles = withNeighbourTiles([corner, east]);

        expect(tiles.slice(0, 2)).toEqual([corner, east]);
        expect(tiles.slice(2).map(({wrap, canonical: {x, y}}) => [wrap, x, y])).toEqual([
            [-1, 3, 0], [-1, 3, 1], [0, 0, 1], [0, 1, 1],
            [0, 2, 0], [0, 2, 1]
        ]);
    });

    test('adds neighbours only at the finest zoom level, and none that overlaps a tile at another zoom level', () => {
        const far = new OverscaledTileID(15, 0, 15, 10, 10);
        const near = new OverscaledTileID(16, 0, 16, 22, 20);

        const keys = withNeighbourTiles([far, near]).map(({key}) => key);

        expect(keys).not.toContain(new OverscaledTileID(15, 0, 15, 9, 10).key);
        expect(keys).not.toContain(new OverscaledTileID(16, 0, 16, 21, 20).key);
        expect(keys).toContain(new OverscaledTileID(16, 0, 16, 23, 20).key);
    });
});

describe('trimMeshTileCache', () => {
    test('evicts oldest mesh tiles above the byte budget while preserving cache capacity for subsequent tiles', () => {
        const evicted: number[] = [];
        const cache = new TileCache(10, (tile) => evicted.push(tile.tileID.canonical.x));
        const layer = createStyleLayer({id: 'landmarks', type: 'mesh', source: 'tiles', 'source-layer': 'landmarks'}, {}) as MeshStyleLayer;

        trimMeshTileCache(cache);
        expect(cache.max).toBe(10);

        const chunkBytes = Math.floor(MESH_CACHE_BYTES * 0.6);
        for (let x = 0; x < 3; x++) {
            const tileID = new OverscaledTileID(16, 0, 16, x, 0);
            const tile = new Tile(tileID, 512);
            const bucket = new MeshBucket({index: 0, layers: [layer], zoom: 16, pixelRatio: 1, overscaling: 1, collisionBoxArray: null, sourceLayerIndex: 0, sourceID: 'tiles'});
            bucket.palette = new Uint8Array(chunkBytes);
            tile.buckets = {landmarks: bucket};
            cache.add(tileID, tile);
            trimMeshTileCache(cache);
        }

        expect(evicted).toEqual([0, 1]);
        expect(cache.order).toHaveLength(1);
        expect(cache.max).toBe(10);
    });
});

describe('drawsMeshes', () => {
    test('is true for a source that a mesh layer visible at the zoom level draws', () => {
        const layers: Record<string, StyleLayer> = {
            buildings: createStyleLayer({id: 'buildings', type: 'fill-extrusion', source: 'tiles', 'source-layer': 'building'}, {}),
            landmarks: createStyleLayer({id: 'landmarks', type: 'mesh', source: 'tiles', 'source-layer': 'landmarks', minzoom: 14}, {})
        };

        expect(drawsMeshes(layers, 'tiles', 15)).toBe(true);
        expect(drawsMeshes(layers, 'tiles', 13)).toBe(false);
        expect(drawsMeshes(layers, 'other', 15)).toBe(false);
        expect(drawsMeshes(undefined, 'tiles', 15)).toBe(false);
    });
});
