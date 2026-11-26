uniform lowp vec3 u_lightpos_globe;
uniform highp vec3 u_units;
uniform sampler2D u_palette;

layout(location = 0) in vec4 a_pos;
layout(location = 1) in vec2 a_anchor;

out highp vec3 v_position;
flat out mediump vec3 v_color;
#ifdef GLOBE
out vec3 v_lightpos_globe;
#endif

#pragma maplibre: define highp vec4 color

void main() {
    #pragma maplibre: initialize highp vec4 color

    highp vec2 pos = a_anchor + a_pos.xy * u_units.x;
    highp float z = a_pos.z * u_units.y;
    int colorIndex = int(a_pos.w) & 0xffff;
    vec3 tileColor = texelFetch(u_palette, ivec2(colorIndex & 0xff, colorIndex >> 8), 0).rgb;
    gl_Position = projectTileFor3D(pos, z + get_elevation(a_anchor));

    v_color = tileColor * (1.0 - color.a) + color.rgb;
    v_position = vec3(a_pos.xy * u_units.z, z);

    #ifdef GLOBE
        v_lightpos_globe = transpose(globeGetRotationMatrix(projectToSphere(pos, pos))) * u_lightpos_globe;
    #endif
}
