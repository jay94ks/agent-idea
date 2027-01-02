shader_type spatial;
render_mode unshaded, cull_disabled, depth_draw_never, fog_disabled;

uniform float radius_x = 2.0;
uniform bool infaller = false;
uniform bool tracking = false;
uniform bool capture = false;
uniform vec3 capture_aim = vec3(-0.4, 0.0, -0.9);
uniform float capture_depth = 0.0;
uniform float strain = 0.0;
uniform sampler2D traced_phi : filter_nearest, repeat_disable;
uniform float shadow_edge = 0.0;
uniform float first_theta = 0.0;
varying vec3 dome_direction;

void vertex() {
    dome_direction = VERTEX;
}

float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}

// A Cartesian shell lattice keeps procedural stars free of polar texture seams.
vec3 star_layer(vec3 d, float density, float seed, float threshold) {
    vec3 p = d * density + seed;
    vec3 id = floor(p);
    vec3 f = fract(p);
    float h = hash31(id);
    vec3 center = 0.23 + 0.54 * vec3(hash31(id + 13.0), hash31(id + 29.0), hash31(id + 47.0));
    float dist = length(f - center);
    float size = mix(0.065, 0.14, h * h);
    float aa = clamp(length(fwidth(p)) * 0.25, 0.012, 0.095);
    float point = 1.0 - smoothstep(max(0.01, size - aa), size + aa, dist);
    vec3 tone = mix(vec3(0.49, 0.73, 1.0), vec3(1.0, 0.66, 0.39), hash31(id + 8.0));
    return tone * point * step(threshold, h) * (0.45 + h);
}

vec3 starfield(vec3 d) {
    float galactic = dot(d, normalize(vec3(0.24, 0.89, 0.41)));
    float cloud = exp(-8.0 * abs(galactic));
    float filament = 0.58 + 0.23 * sin(27.0*d.x + 13.0*d.z) + 0.15 * sin(57.0*d.y - 17.0*d.x);
    vec3 color = vec3(0.004, 0.007, 0.016) + cloud * filament * vec3(0.030, 0.044, 0.075);
    color += star_layer(d, 35.0, 4.2, 0.53);
    color += star_layer(d, 81.0, 7.7, 0.42) * 0.58;
    color += star_layer(d, 15.0, 2.6, 0.81) * 1.8;
    return color;
}

void fragment() {
    vec3 ray = normalize(dome_direction);
    // Optical axis is camera-forward (-Z); theta is apparent angular distance.
    float depth = (infaller || tracking) ? pow(radius_x, -0.52) : 0.0;
    vec3 aim = tracking ? normalize(vec3(-0.49 + 0.11 * depth / (1.0 + depth), 0.02, -1.0)) : vec3(0.0, 0.0, -1.0);
    if (capture) {
        aim = normalize(capture_aim);
        depth = 0.45 + 2.0 * capture_depth;
    }
    float theta = acos(clamp(dot(ray, aim), -1.0, 1.0));
    float edge = tracking ? 0.18 + 0.25 * depth / (1.0 + depth) : (infaller ? 0.24 + 0.82 * depth / (1.0 + depth) : 0.213);
    if (capture) { edge = mix(0.193, 0.275, capture_depth); }
    float ring_gap = theta - edge;
    float bend = ((infaller || tracking || capture) ? 0.097 + 0.027 * depth : 0.075) / (abs(ring_gap) + 0.065);
    float source_theta = theta + bend + 0.16 * depth * sin(theta);
    vec3 right = normalize(cross(aim, vec3(0.0, 1.0, 0.0)));
    vec3 up = cross(right, aim);
    vec2 offset = vec2(dot(ray, right), dot(ray, up));
    vec2 az = offset / max(length(offset), 0.0001);
    vec3 source = normalize((right * az.x + up * az.y) * sin(source_theta) + aim * cos(source_theta) + vec3(0.00001, 0.00002, 0.0));
    // Display approximation: incoming sky stays present away from capture cone.
    float open_sky = smoothstep(-0.008, 0.022, ring_gap);
    float tone = clamp(0.72 + 0.42 * depth * (0.30 + theta), 0.63, 2.3);
    vec3 stars = starfield(source) * tone;
    float thin = exp(-abs(ring_gap - 0.011) / 0.0034);
    float second = exp(-abs(ring_gap + 0.012) / 0.0055);
    float halo = exp(-abs(ring_gap - 0.011) / 0.028);
    float arcs = 0.55 + 0.45 * smoothstep(-0.65, 0.95, sin(12.0 * az.x + 8.0 * az.y + depth));
    vec3 rings = vec3(0.70, 0.34, 0.13) * (thin * 1.6 + halo * 0.12) * arcs;
    rings += vec3(0.19, 0.43, 0.72) * second * 0.31;
    float rim = smoothstep(0.32, 0.87, length(ray.xy));
    vec3 color = vec3(0.0010, 0.0016, 0.0045) + stars * open_sky + rings;
    if (infaller) {
        // Equidistant fisheye, h is the actual 3D render target height.
        vec2 screen_offset = (SCREEN_UV - 0.5) * VIEWPORT_SIZE / VIEWPORT_SIZE.y;
        screen_offset.y = -screen_offset.y;
        float rho = length(screen_offset);
        float angle = 3.14159265359 * rho;
        vec2 bearing = screen_offset / max(rho, 0.000001);
        float j = sqrt(clamp((angle - first_theta) / (3.14159265359 - first_theta), 0.0, 1.0)) * float(textureSize(traced_phi, 0).x - 1);
        int a = int(floor(j));
        int b = min(a + 1, textureSize(traced_phi, 0).x - 1);
        float p = texelFetch(traced_phi, ivec2(a, 0), 0).r;
        float q = texelFetch(traced_phi, ivec2(b, 0), 0).r;
        float phase = mix(p, q, fract(j));
        vec3 infinity_direction = vec3(bearing * sin(phase), cos(phase));
        float mask = smoothstep(-1.55 / VIEWPORT_SIZE.y, 1.55 / VIEWPORT_SIZE.y, angle - shadow_edge);
        color = vec3(0.0010, 0.0016, 0.0045);
        if (angle <= 3.14159265359 && p >= 0.0 && q >= 0.0) {
            color += mask * starfield(infinity_direction);
        }
    }
    color += vec3(0.075, 0.012, 0.008) * strain * rim * (0.27 + 0.73 * abs(az.y));
    ALBEDO = color;
}
