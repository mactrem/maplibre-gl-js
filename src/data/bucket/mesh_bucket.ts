import {MeshLayoutArray} from '../array_types.g.ts';
import {meshAttributes} from './mesh_attributes.ts';
import {SegmentVector} from '../segment.ts';
import {ProgramConfigurationSet} from '../program_configuration.ts';
import {TriangleIndexArray} from '../index_array_type.ts';
import {EXTENT} from '../extent.ts';
import {register} from '../../util/web_worker_transfer.ts';
import {RGBAImage} from '../../util/image.ts';
import {Texture} from '../../webgl/texture.ts';

import type {CanonicalTileID} from '../../tile/tile_id.ts';
import type {Bucket, BucketParameters, IndexedFeature, PopulateParameters} from '../bucket.ts';
import type {MeshStyleLayer} from '../../style/style_layer/mesh_style_layer.ts';
import type {Context} from '../../webgl/context.ts';
import type {IndexBuffer} from '../../webgl/index_buffer.ts';
import type {VertexBuffer} from '../../webgl/vertex_buffer.ts';
import type {FeatureStates} from '../../source/source_state.ts';
import type {ImagePosition} from '../../render/image_atlas.ts';
import type {VectorTileFeatureLike, VectorTileLayerLike} from '@maplibre/vt-pbf';

export const PALETTE_WIDTH = 256;

type PopulateMeshBucket = (bucket: MeshBucket, features: IndexedFeature[], options: PopulateParameters, canonical: CanonicalTileID) => void;
let populateMeshBucket: PopulateMeshBucket | undefined;

/** Registers the worker-only {@link MeshBucket} populator so the main bundle omits mesh packing code. */
export function registerMeshBucketPopulator(populate: PopulateMeshBucket): void {
    populateMeshBucket = populate;
}

/** Holds packed vertex, index, and color-palette buffers for a family of `mesh` style layers. */
export class MeshBucket implements Bucket {
    index: number;
    zoom: number;
    overscaling: number;
    layers: MeshStyleLayer[];
    layerIds: string[];
    stateDependentLayers: MeshStyleLayer[];
    stateDependentLayerIds: string[];
    hasDependencies: boolean;

    layoutVertexArray: MeshLayoutArray;
    layoutVertexBuffer: VertexBuffer;
    indexArray: TriangleIndexArray;
    indexBuffer: IndexBuffer;
    programConfigurations: ProgramConfigurationSet<MeshStyleLayer>;
    segments: SegmentVector;
    uploaded: boolean;
    /** `[xyUnit, zUnit]` step sizes in `EXTENT` units and meters. */
    units: [number, number];
    palette: Uint8Array | null;
    paletteTexture: Texture;
    /** `[minX, minY, minZ, maxX, maxY, maxZ]` in `EXTENT` units (`x`, `y`) and meters (`z`). */
    bounds: number[];
    groupFeatures: number[];
    groupParts: number[];
    partNames?: readonly string[];

    constructor(options: BucketParameters<MeshStyleLayer>) {
        this.zoom = options.zoom;
        this.overscaling = options.overscaling;
        this.layers = options.layers;
        this.layerIds = this.layers.map(layer => layer.id);
        this.index = options.index;
        this.hasDependencies = false;

        this.layoutVertexArray = new MeshLayoutArray();
        this.indexArray = new TriangleIndexArray();
        this.programConfigurations = new ProgramConfigurationSet(options.layers, options.zoom);
        this.segments = new SegmentVector();
        this.stateDependentLayerIds = this.layers.filter((l) => l.isStateDependent()).map((l) => l.id);
        this.bounds = [EXTENT, EXTENT, 0, 0, 0, 0];
        this.groupFeatures = [];
        this.groupParts = [];
    }

    populate(features: IndexedFeature[], options: PopulateParameters, canonical: CanonicalTileID): void {
        populateMeshBucket?.(this, features, options, canonical);
    }

    addFeatures(): void {}

    update(states: FeatureStates, vtLayer: VectorTileLayerLike, imagePositions: Record<string, ImagePosition>): void {
        if (!this.stateDependentLayers.length) return;
        this.programConfigurations.updatePaintArrays(states, paintGroupsOf(vtLayer, this), this.stateDependentLayers, {imagePositions});
    }

    isEmpty(): boolean {
        return this.layoutVertexArray.length === 0;
    }

    uploadPending(): boolean {
        return !this.uploaded || this.programConfigurations.needsUpload;
    }

    upload(context: Context): void {
        if (!this.uploaded) {
            this.layoutVertexBuffer = context.createVertexBuffer(this.layoutVertexArray, meshAttributes.members);
            this.indexBuffer = context.createIndexBuffer(this.indexArray);
            const colors = this.palette.length / 4;
            const width = Math.min(colors, PALETTE_WIDTH);
            const image = new RGBAImage({width, height: colors / width}, this.palette);
            this.paletteTexture = new Texture(context, image, context.gl.RGBA, {premultiply: false});
            this.palette = null;
        }
        this.programConfigurations.upload(context);
        this.uploaded = true;
    }

    byteLength(): number {
        const {layoutVertexArray, indexArray, palette, paletteTexture} = this;
        const paletteBytes = palette ? palette.byteLength : (paletteTexture ? paletteTexture.size[0] * paletteTexture.size[1] * 4 : 0);
        return layoutVertexArray.length * layoutVertexArray.bytesPerElement + indexArray.length * indexArray.bytesPerElement + paletteBytes;
    }

    destroy(): void {
        if (!this.layoutVertexBuffer) return;
        this.layoutVertexBuffer.destroy();
        this.indexBuffer.destroy();
        this.paletteTexture.destroy();
        this.programConfigurations.destroy();
        this.segments.destroy();
    }
}

register('MeshBucket', MeshBucket, {omit: ['layers']});

function paintGroupsOf(vtLayer: VectorTileLayerLike, {groupFeatures, groupParts, partNames}: MeshBucket): VectorTileLayerLike {
    return {
        version: vtLayer.version,
        name: vtLayer.name,
        extent: vtLayer.extent,
        length: groupFeatures.length,
        feature(group: number): VectorTileFeatureLike {
            const feature = vtLayer.feature(groupFeatures[group]);
            const part = partNames?.[groupParts[group]];
            if (part === undefined) return feature;
            return {...feature, properties: {...feature.properties, part}, loadGeometry: () => feature.loadGeometry()};
        }
    };
}
