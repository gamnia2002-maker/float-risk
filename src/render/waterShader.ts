import { Color, DoubleSide, ShaderMaterial, Vector2, Vector4 } from 'three';
import type { SimulationSnapshot } from '../sim/engine';

import { SUN_DIRECTION } from './assets/TextureFactory';

export const MAX_WATER_RIPPLES = 8;

const waveFunctions = `
  const int MAX_RIPPLES = ${MAX_WATER_RIPPLES};
  uniform float uTime;
  uniform float uWindSpeed;
  uniform vec2 uWindDirection;
  uniform float uTyphoonIntensity;
  uniform vec4 uRipples[MAX_RIPPLES];
  uniform float uRippleDurations[MAX_RIPPLES];

  float rippleHeight(vec2 p) {
    float height = 0.0;
    for (int i = 0; i < MAX_RIPPLES; i++) {
      vec4 ripple = uRipples[i];
      float age = uTime - ripple.z;
      float duration = uRippleDurations[i];
      if (duration > 0.0 && age >= 0.0 && age < duration) {
        float distanceToCenter = length(p - ripple.xy);
        float front = distanceToCenter - age * 5.1;
        float envelope = exp(-abs(front) * 0.92) * (1.0 - smoothstep(0.0, duration, age));
        height += sin(front * 5.8) * envelope * ripple.w * 0.19;
      }
    }
    return height;
  }

  float waterHeight(vec2 p) {
    float wind = clamp(uWindSpeed / 45.0, 0.0, 1.5);
    float amplitude = 0.045 + 0.23 * wind + 0.62 * uTyphoonIntensity;
    vec2 crossWind = vec2(-uWindDirection.y, uWindDirection.x);
    float speed = 1.1 + 1.3 * wind;
    float primary = sin(dot(p, uWindDirection) * 0.72 - uTime * speed);
    float secondary = sin(dot(p, uWindDirection * 0.57 + crossWind * 0.82) * 1.36 - uTime * speed * 1.43);
    float chop = sin(dot(p, uWindDirection + crossWind * 0.53) * 2.1 - uTime * speed * 1.7);
    return amplitude * (primary * 0.62 + secondary * 0.27 + chop * 0.11);
  }
`;

export function createWaterMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide, forceSinglePass: true,
    uniforms: {
      uTime: { value: 0 },
      uWindSpeed: { value: 0 },
      uWindDirection: { value: new Vector2(0, -1) },
      uTyphoonIntensity: { value: 0 },
      uXrayMode: { value: 0 },
      uSunDirection: { value: SUN_DIRECTION },
      uSkyColor: { value: new Color('#b9d8ec') },
      uWaterColor: { value: new Color('#246778') },
      uRipples: { value: Array.from({ length: MAX_WATER_RIPPLES }, () => new Vector4()) },
      uRippleDurations: { value: new Float32Array(MAX_WATER_RIPPLES) },
    },
    vertexShader: `
      ${waveFunctions}
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        worldPos.y += waterHeight(worldPos.xz) + rippleHeight(worldPos.xz);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      ${waveFunctions}
      uniform float uXrayMode;
      uniform vec3 uSunDirection;
      uniform vec3 uSkyColor;
      uniform vec3 uWaterColor;
      varying vec3 vWorldPos;

      void main() {
        vec2 p = vWorldPos.xz;
        float h = waterHeight(p);
        float dx = waterHeight(p + vec2(0.12, 0.0)) - h;
        float dz = waterHeight(p + vec2(0.0, 0.12)) - h;
        float range = length(cameraPosition - vWorldPos);
        vec2 q = vec2(dot(p, uWindDirection), dot(p, vec2(-uWindDirection.y, uWindDirection.x)));
        float a1 = q.x * 2.15 + q.y * 0.92 - uTime * 1.45;
        float a2 = -q.x * 1.37 + q.y * 2.63 - uTime * 1.92;
        float a3 = q.x * 3.85 - q.y * 2.41 + sin(a1) * 0.65 + uTime * 2.3;
        vec2 fine = vec2(cos(a1) * 0.52 - cos(a2) * 0.36 + cos(a3) * 0.24,
                         sin(a1) * 0.38 + sin(a2) * 0.48 - sin(a3) * 0.22);
        vec2 slope = vec2(dx, dz) / 0.12 + fine * mix(0.068, 0.022, smoothstep(18.0, 95.0, range));
        vec3 normal = normalize(vec3(-slope.x, 1.0, -slope.y));
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = 0.035 + 0.965 * pow(1.0 - abs(dot(viewDir, normal)), 4.0);
        vec3 reflected = reflect(-viewDir, normal);
        vec3 projectedSky = mix(uSkyColor, vec3(0.19,0.44,0.79), smoothstep(0.015,0.88,reflected.y));
        float alignment = max(dot(reflected, uSunDirection), 0.0);
        float sun = pow(alignment, 260.0) * 1.35 + pow(alignment, 48.0) * 0.16;
        float chop = smoothstep(0.32, 0.82, h) * uTyphoonIntensity;
        float ripples = smoothstep(0.015, 0.095, abs(rippleHeight(p)));
        float xray = smoothstep(0.0, 1.0, uXrayMode);
        vec3 color = mix(uWaterColor * (1.0 + h * 0.31), projectedSky, fresnel * mix(0.86, 0.34, xray));
        color += vec3(1.0, 0.89, 0.67) * sun * 0.89 * (1.0 - xray * 0.8);
        color = mix(color, vec3(0.69, 0.83, 0.84), (chop * 0.46 + ripples * 0.35) * (1.0 - xray * 0.8));
        gl_FragColor = vec4(color, mix(0.95, 0.16 + fresnel * 0.14, xray));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/** 以模擬時間同步風浪與漣漪，並套用呼叫端提供的 X 光模式進度。 */
export function updateWaterMaterial(
  material: ShaderMaterial,
  snapshot: Pick<SimulationSnapshot, 'time' | 'environment' | 'effects'>,
  xrayMode: number,
): void {
  const { time, environment, effects } = snapshot;
  const { uniforms } = material;
  const direction = environment.windDirDeg * Math.PI / 180;
  uniforms.uTime.value = time;
  uniforms.uWindSpeed.value = environment.windSpeed;
  (uniforms.uWindDirection.value as Vector2).set(Math.sin(direction), -Math.cos(direction));
  uniforms.uTyphoonIntensity.value = environment.typhoonIntensity;
  uniforms.uXrayMode.value = Math.min(1, Math.max(0, xrayMode));

  const ripples = effects.filter(effect => effect.kind === 'ripple' && effect.startedAt <= time
    && time < effect.startedAt + effect.duration).slice(-MAX_WATER_RIPPLES);
  const slots = uniforms.uRipples.value as Vector4[];
  const durations = uniforms.uRippleDurations.value as Float32Array;
  for (let index = 0; index < MAX_WATER_RIPPLES; index++) {
    const ripple = ripples[index];
    if (ripple) slots[index].set(ripple.worldPos.x, ripple.worldPos.z, ripple.startedAt, ripple.strength);
    else slots[index].set(0, 0, 0, 0);
    durations[index] = ripple?.duration ?? 0;
  }
}
