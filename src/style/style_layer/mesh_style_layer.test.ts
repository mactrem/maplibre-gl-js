import {describe, expect, test} from 'vitest';
import Point from '@mapbox/point-geometry';
import {mat4} from 'gl-matrix';
import {MeshStyleLayer} from './mesh_style_layer.ts';

import type {VectorTileFeatureLike} from '@maplibre/vt-pbf';
import type {QueryIntersectsFeatureParams} from '../style_layer.ts';

describe('MeshStyleLayer', () => {
    test('hits a feature where the query meets the prism over its footprint, raised by the terrain at its anchor', () => {
        const layer = new MeshStyleLayer({id: 'landmarks-3d', type: 'mesh', source: 'landmarks'}, {});
        const footprint = [[new Point(0, 0), new Point(100, 0), new Point(100, 100), new Point(0, 100), new Point(0, 0)]];
        const feature = {type: 3, id: 1, extent: 8192, properties: {render_min_height: 0, render_height: 50}, loadGeometry: () => footprint} as VectorTileFeatureLike;
        const elevations: Array<[number, number]> = [];
        function getElevation(x: number, y: number): number {
            elevations.push([x, y]);
            return 1000;
        }

        expect(layer.queryIntersectsFeature(queryAt(new Point(50, -20), feature, footprint))).not.toBe(false);
        expect(layer.queryIntersectsFeature(queryAt(new Point(50, -80), feature, footprint))).toBe(false);
        expect(layer.queryIntersectsFeature({...queryAt(new Point(50, -1020), feature, footprint), getElevation})).not.toBe(false);
        expect(layer.queryIntersectsFeature({...queryAt(new Point(50, 50), feature, footprint), getElevation})).toBe(false);
        expect(elevations).toEqual([[50, 50], [50, 50]]);
    });

    test('misses a feature that does not say how high it stands', () => {
        const layer = new MeshStyleLayer({id: 'landmarks-3d', type: 'mesh', source: 'landmarks'}, {});
        const footprint = [[new Point(0, 0), new Point(100, 0), new Point(100, 100), new Point(0, 100), new Point(0, 0)]];
        const feature = {type: 3, id: 1, extent: 8192, properties: {}, loadGeometry: () => footprint} as VectorTileFeatureLike;

        expect(layer.queryIntersectsFeature(queryAt(new Point(50, 50), feature, footprint))).toBe(false);
    });
});

/**
 * A point query through a camera that looks north at an angle, so that a point `z` metres up
 * appears `z` pixels further up the screen than the ground beneath it.
 */
function queryAt(point: Point, feature: VectorTileFeatureLike, geometry: Point[][]): QueryIntersectsFeatureParams {
    const pixelPosMatrix = mat4.fromValues(
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, -1, 1, 0,
        0, 0, 0, 1);
    return {queryGeometry: [point], feature, geometry, pixelPosMatrix, getElevation: undefined} as unknown as QueryIntersectsFeatureParams;
}
