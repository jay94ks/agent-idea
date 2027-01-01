// Direct light in linear RGB. Use highp floats and normalized N, V and L.
// The material supplies perceptual roughness r. Both lobes use alpha = r*r.
const float PI = 3.14159265359;

float D_GGX(float NoH, float roughness) {
  float r = clamp(roughness, 0.04, 1.0);
  float a = r * r;
  float a2 = a * a;
  float cos2 = NoH * NoH;
  float denom = (1.0 - cos2) + cos2 * a2;
  return a2 / (PI * denom * denom);
}

float V_SmithGGXCorrelated(float NoV, float NoL, float roughness) {
  float r = clamp(roughness, 0.04, 1.0);
  float a = r * r;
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
  float NoV = clamp(dot(N, V), 0.0, 1.0);
  float NoL = clamp(dot(N, L), 0.0, 1.0);
  vec3 sumVL = V + L;
  if (NoV <= 0.0 || NoL <= 0.0 || dot(sumVL, sumVL) < 1e-8) return vec3(0.0);
  vec3 H = normalize(sumVL);
  float NoH = clamp(dot(N, H), 0.0, 1.0);
  float HoV = clamp(dot(H, V), 0.0, 1.0);

  vec3 F0 = mix(vec3(0.04), baseColor, metallic);
  vec3 F = F_Schlick(HoV, F0);
  float D = D_GGX(NoH, roughness);
  float Vis = V_SmithGGXCorrelated(NoV, NoL, roughness);

  vec3 specular = D * Vis * F;
  vec3 kD = (1.0 - F) * (1.0 - metallic);
  vec3 diffuse = kD * baseColor / PI;
  return (diffuse + specular) * radiance * NoL;
}
