uniform lowp vec3 u_lightcolor;
uniform lowp vec3 u_lightpos;
uniform lowp float u_lightintensity;
uniform lowp float u_opacity;

in highp vec3 v_position;
flat in mediump vec3 v_color;
#ifdef GLOBE
in vec3 v_lightpos_globe;
#endif

void main() {
    #ifdef GLOBE
        clipAntimeridian();
    #endif

    // Tile y points south, so negating z turns `dFdx x dFdy` into the outward normal in `u_lightpos` space.
    highp vec3 n = cross(dFdx(v_position), dFdy(v_position));
    highp float len2 = dot(n, n);
    highp vec3 normal = len2 > 0.0 ? n * inversesqrt(len2) : vec3(0.0, 0.0, -1.0);
    normal.z = -normal.z;
    float directional = clamp(dot(normal, u_lightpos), 0.0, 1.0);
    #ifdef GLOBE
        directional = mix(directional, clamp(dot(normal, v_lightpos_globe), 0.0, 1.0), u_projection_transition);
    #endif

    float luminance = dot(v_color, vec3(0.2126, 0.7152, 0.0722));
    directional = mix(1.0 - u_lightintensity, max(1.0 - luminance + u_lightintensity, 1.0), directional);
    vec3 lit = clamp((v_color + 0.03) * directional * u_lightcolor, 0.3 * (1.0 - u_lightcolor), vec3(1.0));
    fragColor = vec4(lit, 1.0) * u_opacity;

    #ifdef OVERDRAW_INSPECTOR
        fragColor = vec4(1.0);
    #endif
}
