import {EXTENT} from '../../data/extent.ts';
import {type QueryIntersectsFeatureParams, StyleLayer} from '../style_layer.ts';
import {MeshBucket} from '../../data/bucket/mesh_bucket.ts';
import {queryIntersectsPrism} from './fill_extrusion_style_layer.ts';
import properties, {type MeshPaintPropsPossiblyEvaluated} from './mesh_style_layer_properties.g.ts';

import type {Transitionable, Transitioning, PossiblyEvaluated} from '../properties.ts';
import type {LayerSpecification} from '@maplibre/maplibre-gl-style-spec';
import type {Bucket, BucketParameters} from '../../data/bucket.ts';
import type {MeshPaintProps} from './mesh_style_layer_properties.g.ts';

export const isMeshStyleLayer = (layer: StyleLayer): layer is MeshStyleLayer => layer.type === 'mesh';

/** Style layer that renders 3D triangle meshes from MLT `Meshes` vector tile layers. */
export class MeshStyleLayer extends StyleLayer {
    _transitionablePaint: Transitionable<MeshPaintProps>;
    _transitioningPaint: Transitioning<MeshPaintProps>;
    paint: PossiblyEvaluated<MeshPaintProps, MeshPaintPropsPossiblyEvaluated>;

    constructor(layer: LayerSpecification, globalState: Record<string, any>) {
        super(layer, properties, globalState);
    }

    createBucket(parameters: BucketParameters<MeshStyleLayer>): MeshBucket {
        return new MeshBucket(parameters);
    }

    queryRadius(bucket: Bucket): number {
        const {bounds: [minX, minY, , maxX, maxY], overscaling} = bucket as MeshBucket;
        return Math.max(0, -minX, -minY, maxX - EXTENT, maxY - EXTENT) * (512 / EXTENT) * overscaling;
    }

    is3D(): boolean {
        return true;
    }

    queryIntersectsFeature({queryGeometry, feature, geometry, pixelPosMatrix, getElevation}: QueryIntersectsFeatureParams): boolean | number {
        const {render_min_height: base, render_height: height} = feature.properties;
        if (typeof base !== 'number' || typeof height !== 'number') return false;

        const ground = getElevation ? getElevation(...footprintCenter(geometry)) : 0;
        return queryIntersectsPrism(queryGeometry, geometry, base + ground, height + ground, pixelPosMatrix);
    }
}

function footprintCenter(geometry: QueryIntersectsFeatureParams['geometry']): [number, number] {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const ring of geometry) {
        for (const {x, y} of ring) {
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
        }
    }
    return [(minX + maxX) * 0.5, (minY + maxY) * 0.5];
}
