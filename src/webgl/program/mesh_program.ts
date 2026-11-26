import {mat3, vec3} from 'gl-matrix';
import {Uniform1f, Uniform1i, Uniform3f} from '../uniform_binding.ts';
import {sphericalToCartesian} from '../../util/util.ts';

import type {Context} from '../context.ts';
import type {UniformValues, UniformLocations} from '../uniform_binding.ts';
import type {IReadonlyTransform} from '../../geo/transform_interface.ts';
import type {LightPropsPossiblyEvaluated} from '../../style/light_properties.g.ts';

const scratchMat3 = mat3.create();

export type MeshUniformsType = {
    'u_lightpos': Uniform3f;
    'u_lightpos_globe': Uniform3f;
    'u_lightintensity': Uniform1f;
    'u_lightcolor': Uniform3f;
    'u_opacity': Uniform1f;
    /** `[xyUnitInTileUnits, zUnitInMeters, xyUnitInMeters]` for the bucket and tile being drawn. */
    'u_units': Uniform3f;
    'u_palette': Uniform1i;
};

const meshUniforms = (context: Context, locations: UniformLocations): MeshUniformsType => ({
    'u_lightpos': new Uniform3f(context, locations.u_lightpos),
    'u_lightpos_globe': new Uniform3f(context, locations.u_lightpos_globe),
    'u_lightintensity': new Uniform1f(context, locations.u_lightintensity),
    'u_lightcolor': new Uniform3f(context, locations.u_lightcolor),
    'u_opacity': new Uniform1f(context, locations.u_opacity),
    'u_units': new Uniform3f(context, locations.u_units),
    'u_palette': new Uniform1i(context, locations.u_palette)
});

const meshUniformValues = (transform: IReadonlyTransform, light: Readonly<LightPropsPossiblyEvaluated>, opacity: number): UniformValues<MeshUniformsType> => {
    const lightPos = sphericalToCartesian(light.position);
    if (light.anchor === 'viewport') vec3.transformMat3(lightPos, lightPos, mat3.fromRotation(scratchMat3, transform.bearingInRadians));
    return {
        'u_lightpos': lightPos,
        'u_lightpos_globe': transform.transformLightDirection(lightPos),
        'u_lightintensity': light.intensity,
        'u_lightcolor': [light.color.r, light.color.g, light.color.b],
        'u_opacity': opacity,
        'u_units': [1, 1, 1],
        'u_palette': 0
    };
};

export {meshUniforms, meshUniformValues};
