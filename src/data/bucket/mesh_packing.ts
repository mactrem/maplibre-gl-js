import {EXTENT} from '../extent.ts';
import {SegmentVector} from '../segment.ts';
import {toEvaluationFeature} from '../evaluation_feature.ts';
import {EvaluationParameters} from '../../style/evaluation_parameters.ts';
import {MLTMeshFeature, type MLTMeshLayer} from '../../source/vector_tile_mlt_mesh.ts';
import {PALETTE_WIDTH, type MeshBucket} from './mesh_bucket.ts';

import type {CanonicalTileID} from '../../tile/tile_id.ts';
import type {IndexedFeature, PopulateParameters} from '../bucket.ts';
import type {ImagePosition} from '../../render/image_atlas.ts';

export const DEFAULT_COLOR = 0xffffff;

const PART_KEY_FACTOR = 0x1000000;
const INT16_MAX = 0x7fff;
const MAX_PALETTE_COLORS = 0x10000;
const MAX_RETAINED_SCRATCH = 262144;

let vertexStamps = new Int32Array(0);
let packedVertices = new Int32Array(0);
let nextTriangles = new Int32Array(0);
let stamp = 0;

const groupByKey = new Map<number, number>();
const groupKeys: number[] = [];
const groupFirst: number[] = [];
const groupLast: number[] = [];

/**
 * Packs filtered {@link MLTMeshFeature} meshes into `bucket`, grouping each feature's triangles by
 * `(part, color)` so data-driven `mesh-color` evaluates once per group rather than per triangle.
 */
export function populateMeshBucket(bucket: MeshBucket, features: IndexedFeature[], {featureIndex}: PopulateParameters, canonical: CanonicalTileID): void {
    const first = features[0]?.feature;
    if (!(first instanceof MLTMeshFeature)) return;

    const packer = new MeshPacker(bucket, first.layer, canonical);
    const filter = bucket.layers[0]._featureFilter;
    const needGeometry = filter.needGeometry;
    const globals = new EvaluationParameters(bucket.zoom);
    const {footprints, zScale} = first.layer;
    const {xyScale} = packer;
    const {bounds} = bucket;
    for (const {feature, id, index, sourceLayerIndex} of features) {
        const o = index * 10;
        if (!(feature instanceof MLTMeshFeature) || footprints[o] > footprints[o + 2]) continue;
        const evalFeature = needGeometry ? toEvaluationFeature(feature, true) : feature;
        if (!filter.filter(globals, evalFeature, canonical)) continue;

        packer.packFeature(feature, id);
        const minX = Math.round(footprints[o] * xyScale);
        const minY = Math.round(footprints[o + 1] * xyScale);
        const maxX = Math.round(footprints[o + 2] * xyScale);
        const maxY = Math.round(footprints[o + 3] * xyScale);
        featureIndex.featureIndexArray.emplaceBack(index, sourceLayerIndex, bucket.index);
        featureIndex.grid3D.insert(featureIndex.featureIndexArray.length - 1, minX, minY, maxX, maxY);
        if (minX < bounds[0]) bounds[0] = minX;
        if (minY < bounds[1]) bounds[1] = minY;
        const minZ = footprints[o + 8] * zScale;
        if (minZ < bounds[2]) bounds[2] = minZ;
        if (maxX > bounds[3]) bounds[3] = maxX;
        if (maxY > bounds[4]) bounds[4] = maxY;
        const maxZ = footprints[o + 9] * zScale;
        if (maxZ > bounds[5]) bounds[5] = maxZ;
    }
    groupByKey.clear();
    if (vertexStamps.length > MAX_RETAINED_SCRATCH) {
        vertexStamps = new Int32Array(0);
        packedVertices = new Int32Array(0);
    }
    if (nextTriangles.length > MAX_RETAINED_SCRATCH) nextTriangles = new Int32Array(0);

    if (bucket.isEmpty()) return;
    bucket.palette = packer.palette();
    bucket.programConfigurations.needsUpload = true;
}

class MeshPacker {
    readonly bucket: MeshBucket;
    readonly layer: MLTMeshLayer;
    readonly xyScale: number;
    readonly xyFactor: number;
    readonly zFactor: number;
    readonly parts?: ArrayLike<number>;
    readonly singleGroup: boolean;
    readonly needsPaint: boolean;
    readonly keepGroups: boolean;
    readonly paintOptions: {imagePositions: Record<string, ImagePosition>; canonical: CanonicalTileID};
    readonly paletteIndexByColor = new Map<number, number>();
    groupCount = 0;

    anchorX = 0;
    anchorY = 0;
    layerAnchorX = 0;
    layerAnchorY = 0;
    vertexStart = 0;
    colorIndex = 0;

    constructor(bucket: MeshBucket, layer: MLTMeshLayer, canonical: CanonicalTileID) {
        const {vertices, indices, colors} = layer.meshes;
        this.bucket = bucket;
        this.layer = layer;
        this.xyScale = EXTENT / layer.extent;
        bucket.units = vertexUnits(layer, this.xyScale);
        this.xyFactor = this.xyScale / bucket.units[0];
        this.zFactor = layer.zScale / bucket.units[1];
        this.needsPaint = bucket.layers.some((l) => !l.paint.get('mesh-color').isConstant());
        this.parts = this.needsPaint ? layer.meshes.parts : undefined;
        this.singleGroup = !this.parts && !colors;
        if (this.singleGroup) this.colorIndex = this.paletteIndex(DEFAULT_COLOR);
        this.keepGroups = bucket.stateDependentLayerIds.length > 0;
        this.paintOptions = {imagePositions: {}, canonical};

        const triangleCount = indices.length / 3;
        const vertexCount = vertices.length / 3;
        bucket.indexArray.reserve(triangleCount);
        bucket.layoutVertexArray.reserve(this.singleGroup ? vertexCount : Math.min(3 * triangleCount, Math.ceil(vertexCount * 1.8)));
        if (this.keepGroups && this.parts) bucket.partNames = layer.meshes.partNames;
    }

    packFeature(feature: MLTMeshFeature, id: number | string | undefined): void {
        const {footprints, meshes: {vertexOffsets, triangleOffsets, partNames}} = this.layer;
        const {index} = feature;
        const startT = triangleOffsets[index];
        const endT = triangleOffsets[index + 1];
        const vertexCount = vertexOffsets[index + 1] - vertexOffsets[index];
        if (endT <= startT) return;

        this.anchorX = Math.round((footprints[index * 10] + footprints[index * 10 + 2]) * 0.5 * this.xyScale);
        this.anchorY = Math.round((footprints[index * 10 + 1] + footprints[index * 10 + 3]) * 0.5 * this.xyScale);
        this.layerAnchorX = this.anchorX / this.xyScale;
        this.layerAnchorY = this.anchorY / this.xyScale;
        this.vertexStart = vertexOffsets[index];
        if (vertexStamps.length < vertexCount) {
            vertexStamps = new Int32Array(Math.max(vertexCount, vertexStamps.length * 2));
            packedVertices = new Int32Array(vertexStamps.length);
        }

        const maxSegmentVertices = Math.min(vertexCount, SegmentVector.MAX_VERTEX_ARRAY_LENGTH);
        if (this.singleGroup) {
            this.packTriangles(startT, startT, endT, null, maxSegmentVertices);
            if (this.needsPaint) {
                const paintFeature = {type: 3 as const, id: this.keepGroups ? id : undefined, properties: feature.properties};
                this.bucket.programConfigurations.populatePaintArrays(this.bucket.layoutVertexArray.length, paintFeature, this.groupCount, this.paintOptions);
            }
            if (this.keepGroups) this.bucket.groupFeatures.push(index);
            this.groupCount++;
            return;
        }

        const groups = this.groupTriangles(startT, endT);
        const baseProperties = this.needsPaint ? feature.properties : undefined;
        const partProperties = this.needsPaint && this.parts ? {...baseProperties, part: ''} : undefined;
        const paintFeature = this.needsPaint ? {type: 3 as const, id: this.keepGroups ? id : undefined, properties: baseProperties} : undefined;
        for (let g = 0; g < groups; g++) {
            const partCode = Math.floor(groupKeys[g] / PART_KEY_FACTOR);
            this.colorIndex = this.paletteIndex(groupKeys[g] - partCode * PART_KEY_FACTOR);
            this.packTriangles(groups === 1 ? startT : groupFirst[g], startT, endT, groups === 1 ? null : nextTriangles, maxSegmentVertices);

            if (this.needsPaint) {
                const part = this.parts ? partNames[partCode] : undefined;
                if (part !== undefined) {
                    partProperties.part = part;
                    paintFeature.properties = partProperties;
                } else {
                    paintFeature.properties = baseProperties;
                }
                this.bucket.programConfigurations.populatePaintArrays(this.bucket.layoutVertexArray.length, paintFeature, this.groupCount, this.paintOptions);
            }
            if (this.keepGroups) {
                this.bucket.groupFeatures.push(index);
                if (this.parts) this.bucket.groupParts.push(partCode);
            }
            this.groupCount++;
        }
    }

    groupTriangles(startT: number, endT: number): number {
        const {parts} = this;
        const {colors} = this.layer.meshes;
        const count = endT - startT;
        if (nextTriangles.length < count) nextTriangles = new Int32Array(Math.max(count, nextTriangles.length * 2));
        groupByKey.clear();
        let groups = 0;
        let lastKey = -1;
        let g = -1;
        for (let t = startT; t < endT; t++) {
            nextTriangles[t - startT] = -1;
            const key = (parts ? parts[t] * PART_KEY_FACTOR : 0) + (colors ? colors[t] & 0xffffff : DEFAULT_COLOR);
            if (key !== lastKey) {
                lastKey = key;
                g = groupByKey.get(key) ?? -1;
                if (g < 0) {
                    g = groups++;
                    groupByKey.set(key, g);
                    groupKeys[g] = key;
                    groupFirst[g] = groupLast[g] = t;
                    continue;
                }
            }
            nextTriangles[groupLast[g] - startT] = t;
            groupLast[g] = t;
        }
        return groups;
    }

    packTriangles(first: number, startT: number, endT: number, next: Int32Array | null, vertexCount: number): void {
        const {layoutVertexArray: vertexArray, indexArray, segments} = this.bucket;
        const {vertices, indices} = this.layer.meshes;
        const {anchorX, anchorY, layerAnchorX, layerAnchorY, xyFactor, zFactor, colorIndex, vertexStart} = this;
        const stamps = vertexStamps;
        const packed = packedVertices;
        let segment = segments.prepareSegment(vertexCount, vertexArray, indexArray);
        let groupStamp = nextStamp();
        let vertexLength = vertexArray.length;
        let triangleLength = indexArray.length;
        let {int16} = vertexArray;
        let {uint16} = indexArray;
        for (let t = first; t < endT && t >= 0; t = next ? next[t - startT] : t + 1) {
            if (segment.vertexLength + 3 > SegmentVector.MAX_VERTEX_ARRAY_LENGTH) {
                vertexArray.length = vertexLength;
                indexArray.length = triangleLength;
                segment = segments.prepareSegment(3, vertexArray, indexArray);
                groupStamp = nextStamp();
            }
            if (vertexLength + 3 > vertexArray.capacity) {
                vertexArray.reserve(vertexLength + 3);
                int16 = vertexArray.int16;
            }
            if (triangleLength + 1 > indexArray.capacity) {
                indexArray.reserve(triangleLength + 1);
                uint16 = indexArray.uint16;
            }
            for (let k = 0; k < 3; k++) {
                const v = indices[t * 3 + k];
                const local = v - vertexStart;
                if (stamps[local] !== groupStamp) {
                    stamps[local] = groupStamp;
                    packed[local] = segment.vertexLength++;
                    const o = vertexLength++ * 6;
                    int16[o] = anchorX;
                    int16[o + 1] = anchorY;
                    int16[o + 2] = Math.round((vertices[v * 3] - layerAnchorX) * xyFactor);
                    int16[o + 3] = Math.round((vertices[v * 3 + 1] - layerAnchorY) * xyFactor);
                    int16[o + 4] = Math.round(vertices[v * 3 + 2] * zFactor);
                    int16[o + 5] = colorIndex;
                }
                uint16[triangleLength * 3 + k] = packed[local];
            }
            triangleLength++;
            segment.primitiveLength++;
        }
        vertexArray.length = vertexLength;
        indexArray.length = triangleLength;
    }

    paletteIndex(color: number): number {
        const {paletteIndexByColor} = this;
        let index = paletteIndexByColor.get(color);
        if (index === undefined) {
            index = Math.min(paletteIndexByColor.size, MAX_PALETTE_COLORS - 1);
            if (index === paletteIndexByColor.size) paletteIndexByColor.set(color, index);
        }
        return index;
    }

    palette(): Uint8Array {
        const count = Math.max(1, this.paletteIndexByColor.size);
        const width = Math.min(count, PALETTE_WIDTH);
        const pixels = new Uint8Array(width * Math.ceil(count / width) * 4);
        for (const [color, index] of this.paletteIndexByColor) {
            const o = index * 4;
            pixels[o] = (color >> 16) & 0xff;
            pixels[o + 1] = (color >> 8) & 0xff;
            pixels[o + 2] = color & 0xff;
            pixels[o + 3] = 0xff;
        }
        return pixels;
    }
}

function nextStamp(): number {
    if (++stamp === 0x7fffffff) {
        vertexStamps.fill(0);
        stamp = 1;
    }
    return stamp;
}

function vertexUnits({footprints, length, zScale}: MLTMeshLayer, xyScale: number): [number, number] {
    let size = 0;
    let height = 0;
    for (let o = 0; o < length * 10; o += 10) {
        if (footprints[o] > footprints[o + 2]) continue;
        size = Math.max(size, footprints[o + 2] - footprints[o], footprints[o + 3] - footprints[o + 1]);
        height = Math.max(height, -footprints[o + 8], footprints[o + 9]);
    }
    let xyUnit = Math.min(xyScale, 1);
    while ((size * xyScale / 2 + 1) / xyUnit > INT16_MAX) xyUnit *= 2;
    let zUnit = zScale;
    while (height * zScale / zUnit > INT16_MAX) zUnit *= 2;
    return [xyUnit, zUnit];
}
