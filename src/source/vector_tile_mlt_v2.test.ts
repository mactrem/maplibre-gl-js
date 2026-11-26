import fs from 'fs';
import {describe, expect, test} from 'vitest';
import {decodeMltTile, meshTileForMainThread} from './vector_tile_mlt_v2.ts';
import {MLTMeshLayer} from './vector_tile_mlt_mesh.ts';
import {MLTVectorTile} from './vector_tile_mlt.ts';
import {deserialize, serialize} from '../util/web_worker_transfer.ts';

const MESH_TILE = 'test/integration/assets/tiles/mlt-mesh/16/34588/21180.mlt';
const V1_TILE = 'test/integration/assets/tiles/mlt/14/8717/5679.mlt';

describe('decodeMltTile', () => {
    test('makes each mesh of a Meshes layer a feature: its properties, its id, how high it stands and its footprint', () => {
        const tile = decodeMltTile(readTile(MESH_TILE));
        const layer = tile.layers.landmarks;

        expect(layer).toBeInstanceOf(MLTMeshLayer);
        expect(layer.extent).toBe(32768);
        const features = Array.from({length: layer.length}, (_, i) => layer.feature(i));
        expect(features.map(({id, properties}) => [id, properties.gml_id, properties.render_min_height, properties.render_height])).toEqual([
            [0, 'tower', 0, 60],
            [1, 'hall', 0, 16],
            [2, 'kiosk', 0, 3],
            [3, 'bridge', 0, 8]
        ]);

        const [ring] = features[0].loadGeometry();
        expect(ring[0]).toEqual(ring[ring.length - 1]);
        expect(signedArea(ring)).toBeGreaterThan(0);
        expect(Math.min(...ring.map(({x}) => x))).toBe(974);
    });

    test('lets a mesh reach past the edge of its tile', () => {
        const layer = decodeMltTile(readTile(MESH_TILE)).layers.landmarks;
        const [bridge] = layer.feature(3).loadGeometry();

        expect(Math.max(...bridge.map(({x}) => x))).toBeGreaterThan(layer.extent);
    });

    test('decodes the v1 layers of a tile that also has v2 layers', () => {
        const v1 = new Uint8Array(readTile(V1_TILE));
        const v2 = new Uint8Array(readTile(MESH_TILE));
        const mixed = new Uint8Array(v1.length + v2.length);
        mixed.set(v1);
        mixed.set(v2, v1.length);

        const tile = decodeMltTile(mixed.buffer);

        expect(Object.keys(tile.layers)).toEqual([...Object.keys(decodeMltTile(v1.buffer).layers), 'landmarks']);
    });
});

describe('meshTileForMainThread', () => {
    test('hands the main thread the bytes of the v1 layers and the Meshes layers without their meshes, which the worker keeps', () => {
        const v1 = new Uint8Array(readTile(V1_TILE));
        const v2 = new Uint8Array(readTile(MESH_TILE));
        const mixed = new Uint8Array(v1.length + v2.length);
        mixed.set(v1);
        mixed.set(v2, v1.length);
        const tile = decodeMltTile(mixed.buffer);

        const {rawTileData, meshLayers} = meshTileForMainThread(mixed.buffer, tile);
        const transferables: Transferable[] = [];
        const received = deserialize(serialize(meshLayers, transferables)) as Record<string, MLTMeshLayer>;

        expect(Object.keys(new MLTVectorTile(rawTileData).layers)).toEqual(Object.keys(decodeMltTile(v1.buffer).layers));
        expect(transferables).toHaveLength(0);
        expect(received.landmarks.meshes).toBeUndefined();
        const sent = tile.layers.landmarks;
        for (let i = 0; i < sent.length; i++) {
            const [before, after] = [sent.feature(i), received.landmarks.feature(i)];
            expect([after.id, after.properties, after.loadGeometry()]).toEqual([before.id, before.properties, before.loadGeometry()]);
        }
        expect(meshTileForMainThread(v1.buffer, decodeMltTile(v1.buffer))).toBeUndefined();
    });
});

function readTile(file: string): ArrayBuffer {
    const bytes = fs.readFileSync(file);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function signedArea(ring: Array<{x: number; y: number}>): number {
    let area = 0;
    for (let i = 0; i < ring.length - 1; i++) area += ring[i].x * ring[i + 1].y - ring[i + 1].x * ring[i].y;
    return area / 2;
}
