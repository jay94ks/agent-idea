// GLSL ES 1.00+ fragment helpers. Supply unit world-space directions,
// linear base color, and a float precision declaration before this file.
float gameLambert(vec3 N, vec3 L) {
    return max(dot(N, L), 0.0);
}

float gameBlinnPhong(vec3 N, vec3 L, vec3 V, float exponent) {
    vec3 sum = L + V;
    float length2 = dot(sum, sum);
    if (dot(N, L) <= 0.0 || dot(N, V) <= 0.0 || length2 < 0.0001) return 0.0;
    vec3 H = sum * inversesqrt(length2);
    return pow(clamp(dot(N, H), 0.0, 1.0), max(exponent, 1.0));
}

float gameRampEdge(float x, float edge, float width) {
    if (width <= 0.0) return x > edge ? 1.0 : 0.0;
    return smoothstep(edge - width, edge + width, x);
}

// Supply ordered cutoffs in cosine units and a nonnegative half-width.
vec3 gameToon(vec3 N, vec3 L, vec2 cutoffs, float width,
              vec3 shadowColor, vec3 midColor, vec3 litColor) {
    float x = dot(N, L);
    vec3 low = mix(shadowColor, midColor, gameRampEdge(x, cutoffs.x, width));
    return mix(low, litColor, gameRampEdge(x, cutoffs.y, width));
}
