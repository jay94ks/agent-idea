shader_type spatial;
render_mode cull_disabled;

uniform sampler2D tex : source_color, hint_default_white, filter_linear_mipmap;
uniform vec4 tint : source_color = vec4(1.0);
uniform vec3 low;
uniform vec3 high;
uniform float rest_center;
uniform float warmth;
uniform float opacity = 1.0;
uniform float tear = 0.0;

vec3 deform(vec3 p) {
    float y = p.y + rest_center;
    vec3 b = y < 0.0 ? low : high;
    float u = clamp((abs(y) - 0.08) / 0.36 * 2.0, 0.0, 2.0);
    float correction = u < 1.0 ? mix(b.x, b.y, smoothstep(0.0, 1.0, u)) : mix(b.y, b.z, smoothstep(1.0, 2.0, u));
    float twist = correction * sin(11.0 * y) * 1.8;
    float wrinkle = 1.0 + 0.36 * correction * sin(35.0 * y + 17.0 * p.z);
    float tooth = tear * exp(-32.0 * abs(y)) * 0.026 * sin(46.0 * p.z + 18.0 * p.x);
    return vec3((cos(twist)*p.x - sin(twist)*p.z)*wrinkle, y * (1.0 + correction) + tooth - rest_center, (sin(twist)*p.x + cos(twist)*p.z)*wrinkle);
}

void vertex() {
    vec3 n = normalize(NORMAL);
    vec3 tangent = normalize(cross(n, abs(n.y) > 0.9 ? vec3(1,0,0) : vec3(0,1,0)));
    vec3 bitangent = cross(n, tangent);
    vec3 p = deform(VERTEX);
    NORMAL = normalize(cross(deform(VERTEX + 0.001*tangent) - p, deform(VERTEX + 0.001*bitangent) - p));
    VERTEX = p;
}

void fragment() {
    vec3 color = texture(tex, UV).rgb * tint.rgb;
    float rim = pow(1.0 - abs(dot(normalize(NORMAL), normalize(VIEW))), 2.2);
    ALBEDO = color;
    ROUGHNESS = 0.65;
    EMISSION = color * 0.29 + rim * mix(vec3(0.13, 0.45, 0.65), vec3(0.47, 0.21, 0.55), warmth);
    if (opacity < 0.995) {
        // Stable object/screen dither dissolves into the underlying gel without transparent sort conflicts.
        float dither = fract(dot(floor(FRAGCOORD.xy), vec2(0.7548777, 0.5698403)));
        if (dither > opacity) { discard; }
    }
}
