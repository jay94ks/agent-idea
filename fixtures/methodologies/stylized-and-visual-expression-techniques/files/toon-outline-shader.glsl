// Expressive cel/toon shading fragment helper with hue-shifted shadows & rim light (GLSL)
vec3 evalStylizedToon(
  vec3 N, vec3 V, vec3 L,
  vec3 baseColor, vec3 shadowTint, vec3 rimColor,
  float threshold, float softness, float rimStrength
) {
  float halfLambert = dot(N, L) * 0.5 + 0.5;
  float litMask = smoothstep(threshold - softness, threshold + softness, halfLambert);

  vec3 shadowColor = baseColor * shadowTint;
  vec3 shaded = mix(shadowColor, baseColor, litMask);

  float fresnel = 1.0 - max(dot(N, V), 0.0);
  float rimMask = smoothstep(0.62, 0.72, fresnel) * smoothstep(0.0, 0.25, halfLambert);
  vec3 rim = rimColor * rimMask * rimStrength;

  // Stylized specular pip (crisp highlight)
  vec3 H = normalize(V + L);
  float spec = smoothstep(0.92, 0.94, max(dot(N, H), 0.0)) * litMask;

  return shaded + rim + vec3(spec * 0.35);
}
