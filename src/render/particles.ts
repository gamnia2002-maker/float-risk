import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Points, ShaderMaterial, type Scene } from 'three';
import type { EffectEmitter, EffectKind, EnvironmentState } from '../sim/types';

const CAPACITY = 3072;
const RATES: Readonly<Record<EffectKind, number>> = { flame: 16, smoke: 18, splash: 48, arc: 28, ripple: 40 };
const PERIOD: Readonly<Record<EffectKind, number>> = { flame: 0.66, smoke: 2.7, splash: 1.15, arc: 0.47, ripple: 1.6 };
const TYPE: Readonly<Record<EffectKind, number>> = { flame: 0, smoke: 1, splash: 2, arc: 3, ripple: 4 };

function noise(seed: number): number {
  const value = Math.imul(seed ^ (seed >>> 12), 0x45d9f3b);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

export function createParticles(scene: Scene) {
  const positions = new Float32Array(CAPACITY * 3);
  const details = new Float32Array(CAPACITY * 4);
  const geometry = new BufferGeometry();
  const pointPosition = new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage);
  const pointDetails = new BufferAttribute(details, 4).setUsage(DynamicDrawUsage);
  geometry.setAttribute('position', pointPosition);
  geometry.setAttribute('aParticle', pointDetails);
  geometry.setDrawRange(0, 0);
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uPointScale: { value: 450 } },
    vertexShader: `
      attribute vec4 aParticle;
      uniform float uPointScale;
      varying vec4 vParticle;
      void main() {
        vParticle = aParticle;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aParticle.x * uPointScale / max(1.0, -mv.z), 1.0, 100.0);
      }
    `,
    fragmentShader: `
      varying vec4 vParticle;
      void main() {
        vec2 p = (gl_PointCoord - vec2(0.5)) * 2.0;
        float radius = length(p);
        float kind = vParticle.z;
        float age = vParticle.y;
        float soft = 1.0 - smoothstep(0.18, 1.0, radius);
        vec3 color;
        float alpha;
        if (kind < 0.5) {
          float flame = length(vec2(p.x * (1.3 - p.y * 0.25), p.y * 0.85));
          color = mix(vec3(1.0, 0.72, 0.16), vec3(0.92, 0.08, 0.01), clamp(flame + age * 0.55, 0.0, 1.0));
          alpha = (1.0 - smoothstep(0.22, 0.94, flame)) * (1.0 - age) * 0.92;
        } else if (kind < 1.5) {
          float grain = sin(p.x * 9.0 + vParticle.w * 12.0) * sin(p.y * 9.0);
          color = mix(vec3(0.028, 0.031, 0.036), vec3(0.16, 0.17, 0.18), age);
          alpha = soft * (1.0 - age) * (0.31 + grain * 0.085);
        } else {
          color = kind < 2.5 ? vec3(0.61, 0.86, 0.92) : kind < 3.5 ? vec3(1.0, 0.79, 0.3) : vec3(0.82, 0.97, 1.0);
          alpha = soft * (1.0 - age);
        }
        gl_FragColor = vec4(color, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const points = new Points(geometry, material);
  points.renderOrder = 2;
  points.frustumCulled = false;
  scene.add(points);

  return {
    resize: (height: number, dpr: number, fov: number) => {
      material.uniforms.uPointScale.value = height * dpr / (2 * Math.tan(fov * Math.PI / 360));
    },
    update(effects: readonly EffectEmitter[], time: number, environment: EnvironmentState): void {
      const windDir = environment.windDirDeg * Math.PI / 180;
      const windX = Math.sin(windDir) * environment.windSpeed * 0.055;
      const windZ = -Math.cos(windDir) * environment.windSpeed * 0.055;
      let count = 0;
      for (let i = effects.length - 1; i >= 0 && count < CAPACITY; i--) {
        const { kind, worldPos, startedAt, strength, duration, id } = effects[i];
        const period = PERIOD[kind];
        const elapsed = time - startedAt;
        const type = TYPE[kind];
        const rate = RATES[kind];
        if (kind === 'ripple') {
          // 水面擴散漣漪：以點粒子沿圓周排列，不增加三角形與 Draw Call。
          if (elapsed < 0 || elapsed >= duration) continue;
          const fraction = (elapsed % period) / period;
          const radius = 0.5 + fraction * (2.4 + strength * 3);
          for (let j = 0; j < rate && count < CAPACITY; j++) {
            const angle = (j / rate) * Math.PI * 2;
            positions[count * 3] = worldPos.x + Math.cos(angle) * radius;
            positions[count * 3 + 1] = worldPos.y + 0.08;
            positions[count * 3 + 2] = worldPos.z + Math.sin(angle) * radius;
            details.set([0.3, fraction, type, noise(id * 601 + j)], count * 4);
            count++;
          }
          continue;
        }
        for (let j = 0; j < rate && count < CAPACITY; j++) {
          const offset = type < 2 ? (j / rate) * period : (j / rate) * 0.23;
          const sinceOffset = elapsed - offset;
          if (sinceOffset < 0) continue;
          const cycle = type < 2 ? Math.floor(sinceOffset / period) : 0;
          const age = sinceOffset - cycle * period;
          if (age >= period || elapsed >= duration) continue;
          const fraction = age / period;
          const seed = id * 601 + j * 17 + cycle * 107;
          const angle = noise(seed) * Math.PI * 2;
          const random = noise(seed + 63);
          const radius = type < 2 ? 0.25 + fraction * 0.62 : age * (1.6 + random * 4.8);
          const drift = type === 1 ? age : age * 0.35;
          const height = type === 0 ? age * (1.8 + strength * 2.1)
            : type === 1 ? 0.47 + age * 1.73
              : age * (2 + random * 5) - age ** 2 * 4.9;
          if (height < -0.02) continue;
          const p = count * 3;
          positions[p] = worldPos.x + Math.cos(angle) * radius + windX * drift;
          positions[p + 1] = worldPos.y + height + 0.09;
          positions[p + 2] = worldPos.z + Math.sin(angle) * radius + windZ * drift;
          const d = count * 4;
          details[d] = type === 0 ? 0.8 + random * 0.8 : type === 1 ? 1.35 + fraction * 2.6
            : type === 2 ? 0.11 + random * 0.22 : 0.19 + random * 0.18;
          details[d + 1] = fraction;
          details[d + 2] = type;
          details[d + 3] = random;
          count++;
        }
      }
      geometry.setDrawRange(0, count);
      if (count > 0) {
        pointPosition.needsUpdate = true;
        pointDetails.needsUpdate = true;
      }
    },
  };
}
