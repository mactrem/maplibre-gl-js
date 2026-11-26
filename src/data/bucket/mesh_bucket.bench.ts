import {test} from 'vitest';
import {MeshBucket} from './mesh_bucket.ts';
import {meshLayerOf} from '../../source/vector_tile_mlt_v2.ts';
import {MeshStyleLayer} from '../../style/style_layer/mesh_style_layer.ts';
import {FeatureIndex} from '../feature_index.ts';
import {OverscaledTileID} from '../../tile/tile_id.ts';
import {EvaluationParameters} from '../../style/evaluation_parameters.ts';

import type {MltColumnLayer, MltMValueColumn} from '../../vendor/mlt-v2-decoder/columns.js';
import type {PopulateParameters} from '../bucket.ts';

const tileID = new OverscaledTileID(16, 0, 16, 34588, 21180);
const layer = meshLayerOf(cityColumns(200, 10));

test('MeshBucket.populate', async ({bench}) => {
    await bench.compare(
        bench('tile colors', () => {
            populate({});
        }),
        bench('mesh-color by part', () => {
            populate({'mesh-color': ['match', ['get', 'part'], 'roof', '#b04030', 'rgba(0, 0, 0, 0)']});
        })
    );
});

/** A bucket of the meshes of {@link layer}, as a worker packs it for a `mesh` layer with `paint`. */
function populate(paint: Record<string, unknown>): MeshBucket {
    const styleLayer = new MeshStyleLayer({id: 'landmarks', type: 'mesh', source: 'landmarks', 'source-layer': 'landmarks', paint} as any, {});
    styleLayer.recalculate(new EvaluationParameters(16), []);
    const bucket = new MeshBucket({index: 0, layers: [styleLayer], zoom: 16, pixelRatio: 1, overscaling: 1, collisionBoxArray: null, sourceLayerIndex: 0, sourceID: 'landmarks'});
    const features = Array.from({length: layer.length}, (_, index) => ({feature: layer.feature(index), id: layer.feature(index).id, index, sourceLayerIndex: 0}));
    bucket.populate(features, {featureIndex: new FeatureIndex(tileID)} as PopulateParameters, tileID.canonical);
    return bucket;
}

/**
 * A `Meshes` layer of `count` buildings in a row, as `decodeTileColumns` decodes it: each a box whose
 * four walls and roof are grids of `cells` by `cells` quads sharing their corners, like a facade of
 * windows, with a triangle-scoped `part` and `color`.
 */
function cityColumns(count: number, cells: number): MltColumnLayer {
    const vertices: number[] = [];
    const indices: number[] = [];
    const parts: number[] = [];
    const colors: number[] = [];
    const geometryOffsets = [0];
    const triangleOffsets = [0];
    for (let f = 0; f < count; f++) {
        const [x0, y0, size, height] = [(f % 20) * 1500 + 200, Math.floor(f / 20) * 1500 + 200, 1000, 3000];
        const faces: Array<(u: number, v: number) => number[]> = [
            (u, v) => [x0 + u * size, y0, v * height],
            (u, v) => [x0 + size, y0 + u * size, v * height],
            (u, v) => [x0 + size - u * size, y0 + size, v * height],
            (u, v) => [x0, y0 + size - u * size, v * height],
            (u, v) => [x0 + u * size, y0 + v * size, height]
        ];
        for (const [face, point] of faces.entries()) {
            const first = vertices.length / 3;
            for (let j = 0; j <= cells; j++) {
                for (let i = 0; i <= cells; i++) vertices.push(...point(i / cells, j / cells).map(Math.round));
            }
            for (let j = 0; j < cells; j++) {
                for (let i = 0; i < cells; i++) {
                    const a = first + j * (cells + 1) + i;
                    indices.push(a, a + 1, a + cells + 2, a, a + cells + 2, a + cells + 1);
                    const part = face === 4 ? 1 : 0;
                    parts.push(part, part);
                    colors.push(part ? 0xa36654 : 0xe3ded4, part ? 0xa36654 : 0xe3ded4);
                }
            }
        }
        geometryOffsets.push(vertices.length / 3);
        triangleOffsets.push(indices.length / 3);
    }
    const mValues: MltMValueColumn[] = [
        {name: 'part', scope: 'triangle', kind: 'strDict', offsets: new Uint32Array(triangleOffsets), codes: new Uint32Array(parts), dictionary: ['wall', 'roof']},
        {name: 'color', scope: 'triangle', kind: 'u32', offsets: new Uint32Array(triangleOffsets), values: new Uint32Array(colors)}
    ];
    return {
        name: 'landmarks',
        extent: 32768,
        version: 2,
        featureCount: count,
        ids: {kind: 'u32', values: new Uint32Array(Array.from({length: count}, (_, f) => f + 1))},
        properties: [],
        vertexValues: [],
        triangleValues: mValues,
        mValues,
        geometry: {
            types: new Uint8Array(count).fill(6),
            layout: 'meshes',
            meshes: true,
            dimension: 3,
            vertices: new Int32Array(vertices),
            zStep: -2,
            heightMode: 'relativeToGround',
            geometryOffsets: new Uint32Array(geometryOffsets),
            triangleOffsets: new Uint32Array(triangleOffsets),
            indexBuffer: new Uint32Array(indices)
        }
    };
}
