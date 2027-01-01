// Minimal energy-conserving Cook-Torrance GGX PBR direct light helper (GLSL)
const float PI = 3.14159265359;

float D_GGX(float NoH, float roughness) {
  float a = max(roughness, 0.04);
  float a2 = a * a;
  float denom = (NoH * NoH) * (a2 - 1.0) + 1.0;
  return a2 / max(PI * denom * denom, 1e-6);
}

float V_SmithGGXCorrelated(float NoV, float NoL, float roughness) {
  float a = max(roughness, 0.04);
  float a2 = a * a;
  float ggxV = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  float ggxL = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / max(ggxV + ggxL, 1e-5);
}

vec3 F_Schlick(float HoV, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - HoV, 0.0, 1.0), 5.0);
}

vec3 evalPbrDirectLight(
  vec3 N, vec3 V, vec3 L, vec3 radiance,
  vec3 baseColor, float metallic, float roughness
) {
  vec3 H = normalize(V + L);
  float NoV = max(dot(N, V), 1e-4);
  float NoL = max(dot(N, L), 0.0);
  float NoH = max(dot(N, H), 0.0);
  float HoV = max(dot(H, V), 0.0);

  vec3 F0 = mix(vec3(0.04), baseColor, metallic);
  vec3 F = F_Schlick(HoV, F0);
  float D = D_GGX(NoH, roughness);
  float Vis = V_SmithGGXCorrelated(NoV, NoL, roughness);

  vec3 specular = D * Vis * F;
  vec3 kD = (1.0 - F) * (1.0 - metallic);
  vec3 diffuse = kD * baseColor / PI;
  return (diffuse + specular) * radiance * NoL;
}
