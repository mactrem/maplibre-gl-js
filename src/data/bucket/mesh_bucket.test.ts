import fs from 'fs';
import {describe, expect, test} from 'vitest';
import {decodeMltTile, meshLayerOf} from '../../source/vector_tile_mlt_v2.ts';
import {MeshBucket} from './mesh_bucket.ts';
import {MeshStyleLayer} from '../../style/style_layer/mesh_style_layer.ts';
import {FeatureIndex} from '../feature_index.ts';
import {OverscaledTileID} from '../../tile/tile_id.ts';
import {EvaluationParameters} from '../../style/evaluation_parameters.ts';
import {Context} from '../../webgl/context.ts';
import {createNullGL} from '../../util/test/null_gl.ts';

import type {LayerSpecification} from '@maplibre/maplibre-gl-style-spec';
import type {MltColumnLayer} from '../../vendor/mlt-v2-decoder/columns.js';
import type {MLTMeshLayer} from '../../source/vector_tile_mlt_mesh.ts';
import type {PopulateParameters} from '../bucket.ts';

const tileID = new OverscaledTileID(16, 0, 16, 34588, 21180);
const hover: LayerSpecification['paint'] = {'mesh-color': ['case', ['boolean', ['feature-state', 'hover'], false], '#ff0000', 'rgba(0,0,0,0)']};

describe('MeshBucket', () => {
    test('packs the triangles of each mesh in groups of one part and one color, and records the groups only when state-dependent', () => {
        const bytes = fs.readFileSync('test/integration/assets/tiles/mlt-mesh/16/34588/21180.mlt');
        const layer = decodeMltTile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)).layers.landmarks as MLTMeshLayer;

        const constantBucket = populatedBucket(layer, {id: 'landmarks', type: 'mesh', source: 'landmarks', 'source-layer': 'landmarks'});
        const stateBucket = populatedBucket(layer, {id: 'landmarks', type: 'mesh', source: 'landmarks', 'source-layer': 'landmarks', paint: hover});

        expect(constantBucket.indexArray).toHaveLength(48);
        expect(constantBucket.groupFeatures).toHaveLength(0);
        expect(new Set(vertexColors(constantBucket))).toEqual(new Set(['255,255,255']));
        expect(stateBucket.groupFeatures).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 3, 3]);
        expect(stateBucket.groupParts.map((code) => stateBucket.partNames[code])).toEqual([
            'wall', 'roof', 'ground', 'wall', 'roof', 'ground', 'wall', 'roof', 'wall', 'roof'
        ]);
    });

    test('leaves out the meshes the filter rejects', () => {
        const bytes = fs.readFileSync('test/integration/assets/tiles/mlt-mesh/16/34588/21180.mlt');
        const layer = decodeMltTile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)).layers.landmarks as MLTMeshLayer;

        const bucket = populatedBucket(layer, {id: 'landmarks', type: 'mesh', source: 'landmarks', 'source-layer': 'landmarks', filter: ['==', ['get', 'gml_id'], 'tower'], paint: hover});

        expect(bucket.indexArray).toHaveLength(12);
        expect(new Set(bucket.groupFeatures)).toEqual(new Set([0]));
    });

    test('splits the vertices that two parts share only when the paint tells the parts apart', () => {
        const vertices = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [10, 10, 0]];
        const triangles = [[0, 1, 2], [3, 2, 1]];
        const layer = meshLayerOf(meshColumns(vertices, triangles, [{name: 'part', scope: 'triangle', kind: 'strDict', offsets: new Uint32Array([0, 2]), codes: new Uint32Array([0, 1]), dictionary: ['wall', 'roof']}]));

        const constant = populatedBucket(layer, {id: 'landmarks', type: 'mesh', source: 'landmarks', 'source-layer': 'landmarks'});
        const byPart = populatedBucket(layer, {id: 'landmarks', type: 'mesh', source: 'landmarks', 'source-layer': 'landmarks', paint: {'mesh-color': ['match', ['get', 'part'], 'roof', '#ff0000', '#0000ff']}});

        expect(constant.layoutVertexArray).toHaveLength(4);
        expect(byPart.layoutVertexArray).toHaveLength(6);
    });

    test('paints a triangle in the vertex-scoped color of its first corner, and white without a color', () => {
        const vertices = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [10, 10, 0]];
        const triangles = [[0, 1, 2], [3, 2, 1]];
        const colored = meshLayerOf(meshColumns(vertices, triangles, [{name: 'color', scope: 'vertex', kind: 'u32', offsets: new Uint32Array([0, 4]), values: new Uint32Array([0xff0000, 0x00ff00, 0x00ff00, 0x0000ff])}]));

        expect(vertexColors(populatedBucket(colored, {id: 'landmarks', type: 'mesh', source: 'landmarks', 'source-layer': 'landmarks'}))).toEqual([
            '255,0,0', '255,0,0', '255,0,0',
            '0,0,255', '0,0,255', '0,0,255'
        ]);
        expect(vertexColors(populatedBucket(meshLayerOf(meshColumns(vertices, triangles)), {id: 'landmarks', type: 'mesh', source: 'landmarks', 'source-layer': 'landmarks'}))).toEqual(Array(4).fill('255,255,255'));
    });

    test('splits a mesh of more than 65,535 vertices into draw calls whose indices count from their own first vertex', () => {
        const triangleCount = 30000;
        const vertices = Array.from({length: triangleCount * 3}, (_, v) => [v % 1000, Math.floor(v / 1000), v % 3 === 2 ? 100 : 0]);
        const triangles = Array.from({length: triangleCount}, (_, t) => [t * 3, t * 3 + 1, t * 3 + 2]);

        const bucket = populatedBucket(meshLayerOf(meshColumns(vertices, triangles)), {id: 'landmarks', type: 'mesh', source: 'landmarks', 'source-layer': 'landmarks'});

        const segments = bucket.segments.get();
        expect(segments.map(({vertexLength}) => vertexLength)).toEqual([65535, 90000 - 65535]);
        expect(segments.reduce((sum, {primitiveLength}) => sum + primitiveLength, 0)).toBe(triangleCount);
        for (const {vertexLength, primitiveOffset, primitiveLength} of segments) {
            const indices = bucket.indexArray.uint16.subarray(primitiveOffset * 3, (primitiveOffset + primitiveLength) * 3);
            expect(Math.max(...indices)).toBe(vertexLength - 1);
        }
    });

    test('stores each vertex as an offset from its anchor, in units that coarsen only for a mesh too large for 16 bits', () => {
        const vertices = [[1000, 2000, 0], [1003, 2000, 150], [1000, 2007, 150]];
        const small = populatedBucket(meshLayerOf(meshColumns(vertices, [[0, 1, 2]])), {id: 'landmarks', type: 'mesh', source: 'landmarks', 'source-layer': 'landmarks'});
        const huge = populatedBucket(meshLayerOf(meshColumns([[-50000, 0, 0], [50000, 0, 0], [0, 20, 5000000]], [[0, 1, 2]])), {id: 'landmarks', type: 'mesh', source: 'landmarks', 'source-layer': 'landmarks'});

        expect(small.units).toEqual([1, 0.01]);
        expect(vertexPositions(small)).toEqual(vertices.map(([x, y, z]) => [x, y, z / 100]));
        expect(small.bounds).toEqual([1000, 2000, 0, 1003, 2007, 1.5]);
        expect(huge.units).toEqual([2, 0.01 * 256]);
        expect(vertexPositions(huge)).toEqual([[-50000, 0, 0], [50000, 0, 0], [0, 20, 49999.36]]);
    });

    test('counts the bytes of its buffers once they are on the GPU and releases CPU palette bytes', () => {
        const bucket = populatedBucket(meshLayerOf(meshColumns([[0, 0, 0], [10, 0, 0], [0, 10, 0]], [[0, 1, 2]])), {id: 'landmarks', type: 'mesh', source: 'landmarks', 'source-layer': 'landmarks'});
        const bytes = bucket.byteLength();

        bucket.upload(new Context(createNullGL()));

        expect(bytes).toBe(3 * 12 + 6 + 4);
        expect(bucket.palette).toBeNull();
        expect(bucket.byteLength()).toBe(bytes);
    });
});

function vertexColors(bucket: MeshBucket): string[] {
    const {int16} = bucket.layoutVertexArray;
    return Array.from({length: bucket.layoutVertexArray.length}, (_, v) => {
        const index = int16[v * 6 + 5] & 0xffff;
        return bucket.palette.subarray(index * 4, index * 4 + 3).join();
    });
}

function vertexPositions(bucket: MeshBucket): number[][] {
    const {int16} = bucket.layoutVertexArray;
    const [xyUnit, zUnit] = bucket.units;
    return Array.from({length: bucket.layoutVertexArray.length}, (_, v) => {
        const [anchorX, anchorY, x, y, z] = int16.subarray(v * 6, v * 6 + 5);
        return [anchorX + x * xyUnit, anchorY + y * xyUnit, Math.round(z * zUnit * 100) / 100];
    });
}

function populatedBucket(layer: MLTMeshLayer, specification: LayerSpecification): MeshBucket {
    const styleLayer = new MeshStyleLayer(specification, {});
    styleLayer.recalculate(new EvaluationParameters(16), []);
    const bucket = new MeshBucket({index: 0, layers: [styleLayer], zoom: 16, pixelRatio: 1, overscaling: 1, collisionBoxArray: null, sourceLayerIndex: 0, sourceID: 'landmarks'});
    const features = Array.from({length: layer.length}, (_, index) => ({feature: layer.feature(index), id: layer.feature(index).id, index, sourceLayerIndex: 0}));
    bucket.populate(features, {featureIndex: new FeatureIndex(tileID)} as PopulateParameters, tileID.canonical);
    return bucket;
}

function meshColumns(vertices: number[][], triangles: number[][], mValues: MltColumnLayer['mValues'] = []): MltColumnLayer {
    return {
        name: 'landmarks',
        extent: 8192,
        version: 2,
        featureCount: 1,
        properties: [],
        vertexValues: mValues.filter(({scope}) => scope === 'vertex'),
        triangleValues: mValues.filter(({scope}) => scope === 'triangle'),
        mValues,
        geometry: {
            types: new Uint8Array([6]),
            layout: 'meshes',
            meshes: true,
            dimension: 3,
            vertices: new Int32Array(vertices.flat()),
            zStep: -2,
            heightMode: 'relativeToGround',
            geometryOffsets: new Uint32Array([0, vertices.length]),
            triangleOffsets: new Uint32Array([0, triangles.length]),
            indexBuffer: new Uint32Array(triangles.flat())
        }
    };
}
