import {StencilMode} from '../stencil_mode.ts';
import {ColorMode} from '../color_mode.ts';
import {CullFaceMode} from '../cull_face_mode.ts';
import {meshUniformValues} from '../program/mesh_program.ts';
import {EXTENT} from '../../data/extent.ts';
import {earthRadius} from '../../geo/lng_lat.ts';

import type {DepthMode} from '../depth_mode.ts';
import type {FrameRenderContext} from '../../render/frame_render_context.ts';
import type {TileManager} from '../../tile/tile_manager.ts';
import type {MeshStyleLayer} from '../../style/style_layer/mesh_style_layer.ts';
import type {MeshBucket} from '../../data/bucket/mesh_bucket.ts';
import type {CanonicalTileID, OverscaledTileID} from '../../tile/tile_id.ts';

const EARTH_CIRCUMFERENCE = 2 * Math.PI * earthRadius;
const FLAT_GROUND = {minElevation: 0, maxElevation: 0};

/**
 * Draws a `mesh` layer in the translucent pass using two-sided triangles and frustum culling per tile.
 * Below full opacity, a depth-only prepass precedes the color pass so only the frontmost surface blends.
 */
export function drawMesh(tileManager: TileManager, layer: MeshStyleLayer, coords: OverscaledTileID[], frameRenderContext: FrameRenderContext): void {
    const opacity = layer.paint.get('mesh-opacity');
    if (opacity === 0 || frameRenderContext.currentPass !== 'translucent' || coords.length === 0) return;

    const depthMode = frameRenderContext.getDepthModeFor3D();
    if (opacity === 1) {
        drawMeshTiles(tileManager, layer, coords, frameRenderContext, depthMode, StencilMode.disabled, frameRenderContext.colorModeForRenderPass());
        return;
    }
    if (!drawMeshTiles(tileManager, layer, coords, frameRenderContext, depthMode, StencilMode.disabled, ColorMode.disabled)) return;
    drawMeshTiles(tileManager, layer, coords, frameRenderContext, depthMode, frameRenderContext.stencilModeFor3D(), frameRenderContext.colorModeForRenderPass());
}

function drawMeshTiles(
    tileManager: TileManager,
    layer: MeshStyleLayer,
    coords: OverscaledTileID[],
    frameRenderContext: FrameRenderContext,
    depthMode: Readonly<DepthMode>,
    stencilMode: Readonly<StencilMode>,
    colorMode: Readonly<ColorMode>
): boolean {
    const {context, transform, terrain} = frameRenderContext;
    const {gl} = context;
    const {isRenderingGlobe} = frameRenderContext.data;
    const uniformValues = meshUniformValues(transform, frameRenderContext.data.light, layer.paint.get('mesh-opacity'));
    let drewAny = false;

    for (const coord of coords) {
        const bucket = tileManager.getTile(coord).getBucket(layer) as MeshBucket;
        if (!bucket) continue;

        const terrainData = frameRenderContext.getTerrainDataForTile(coord);
        const projectionData = frameRenderContext.getProjectionDataForTile(coord);
        const ground = terrainData ? terrain.getMinMaxElevation(coord) : FLAT_GROUND;
        if (!isRenderingGlobe && isOutOfView(bucket.bounds, ground, projectionData.mainMatrix)) continue;

        drewAny = true;
        const programConfiguration = bucket.programConfigurations.get(layer.id);
        const program = frameRenderContext.useProgram('mesh', programConfiguration);
        context.activeTexture.set(gl.TEXTURE0);
        bucket.paletteTexture.bind(gl.NEAREST, gl.CLAMP_TO_EDGE);
        const [xyUnit, zUnit] = bucket.units;
        uniformValues.u_units = [xyUnit, zUnit, xyUnit / tileUnitsPerMeter(coord.canonical)];
        program.draw(context, gl.TRIANGLES, depthMode, stencilMode, colorMode, CullFaceMode.disabled, uniformValues,
            terrainData, projectionData, layer.id, bucket.layoutVertexBuffer, bucket.indexBuffer, bucket.segments,
            layer.paint, transform.zoom, programConfiguration);
    }
    return drewAny;
}

function tileUnitsPerMeter({z, y}: CanonicalTileID): number {
    const tiles = 2 ** z;
    return tiles * EXTENT / EARTH_CIRCUMFERENCE * Math.cosh(Math.PI * (1 - 2 * (y + 0.5) / tiles));
}

function isOutOfView(bounds: ArrayLike<number>, {minElevation, maxElevation}: {minElevation: number | null; maxElevation: number | null}, matrix: ArrayLike<number>): boolean {
    if (minElevation === null || maxElevation === null) return false;
    let outside = 0b111111;
    for (let corner = 0; corner < 8; corner++) {
        const x = bounds[corner & 1 ? 3 : 0];
        const y = bounds[corner & 2 ? 4 : 1];
        const z = corner & 4 ? bounds[5] + maxElevation : bounds[2] + minElevation;
        const cx = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
        const cy = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
        const cz = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
        const w = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
        outside &= +(cx < -w) | +(cx > w) << 1 | +(cy < -w) << 2 | +(cy > w) << 3 | +(cz < -w) << 4 | +(cz > w) << 5;
        if (!outside) return false;
    }
    return true;
}
