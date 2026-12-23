import {
  BackSide, CanvasTexture, Mesh, PMREMGenerator, RepeatWrapping, Scene, ShaderMaterial,
  SphereGeometry, Vector3, SRGBColorSpace, type WebGLRenderer, type WebGLRenderTarget,
} from 'three';
import { Mulberry32 } from '../../sim/types';

export type PbrSurface = 'pvSilicon' | 'hdpeFloat' | 'concreteRevetment' | 'equipmentCabinet'
  | 'aluminum' | 'walkway' | 'deckPlate' | 'riprap';

export interface PbrTextures {
  map: CanvasTexture;
  normalMap: CanvasTexture;
  roughnessMap: CanvasTexture;
}

interface SurfaceSample {
  color: readonly [number, number, number];
  height: number;
  roughness: number;
}

const fract = (value: number): number => value - Math.floor(value);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

function smooth(min: number, max: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - min) / (max - min)));
  return t * t * (3 - 2 * t);
}

function tileNoise(rng: Mulberry32, frequencyX: number, frequencyY = frequencyX) {
  const values = Float32Array.from({ length: frequencyX * frequencyY }, () => rng.next());
  return (u: number, v: number): number => {
    const x = u * frequencyX;
    const y = v * frequencyY;
    const i = Math.floor(x);
    const j = Math.floor(y);
    const a = fract(x);
    const b = fract(y);
    const row = j * frequencyX;
    const nextRow = ((j + 1) % frequencyY) * frequencyX;
    const nextI = (i + 1) % frequencyX;
    return mix(mix(values[row + i], values[row + nextI], a),
      mix(values[nextRow + i], values[nextRow + nextI], a), b);
  };
}

type SurfaceSampler = (u: number, v: number, large: number, fine: number, streak: number) => SurfaceSample;

const surfaces: Record<PbrSurface, SurfaceSampler> = {
  pvSilicon(u, v, large, fine) {
    const col = Math.floor(u * 6), row = Math.floor(v * 24);
    const x = Math.abs(fract(u * 6) - 0.5), y = Math.abs(fract(v * 24) - 0.5);
    const gap = x > 0.487 || y > 0.471 || x + y * 0.5 > 0.694 || Math.abs(v - 0.5) < 0.004;
    const tone = fract(Math.sin(col * 43.3 + row * 19.1) * 4371) * 9 + large * 6;
    const bar = 1 - smooth(0.012, 0.045, Math.abs(fract(u * 24) - 0.5));
    const finger = 1 - smooth(0.035, 0.115, Math.abs(fract(v * 216) - 0.5));
    const silver = Math.max(bar * 0.83, finger * 0.26);
    return {
      color: gap ? [91, 106, 125] : [mix(15 + tone, 161, silver), mix(24 + tone, 178, silver), mix(53 + tone, 192, silver)],
      height: gap ? 0.12 : 0.18 + silver * 0.075,
      roughness: gap ? 0.41 : 0.21 + fine * 0.05 + silver * 0.14,
    };
  },
  aluminum(u, v, large, fine, streak) {
    const brush = Math.sin(v * 3100 + 1.3 * Math.sin(u * 12.57) + streak * 4);
    const value = 170 + 13 * brush + large * 12 + fine * 6;
    return { color: [value, value + 5, value + 8], height: 0.1 + brush * 0.034, roughness: 0.35 + brush * 0.09 };
  },
  hdpeFloat(_u, v, large, fine) {
    const wet = smooth(0.55, 0.59, v + large * 0.014);
    const value = 71 + large * 10 + fine * 14 - wet * 19;
    return { color: [value, value + 11, value + 16], height: fine * 0.045, roughness: 0.82 - wet * 0.37 };
  },
  walkway(u, v, large, fine) {
    const x = Math.abs(fract(u * 19 + Math.floor(v * 21) * 0.5) - 0.5);
    const y = Math.abs(fract(v * 21) - 0.5);
    const tread = 1 - smooth(0.32, 0.43, x + y * 0.8);
    const value = 76 + large * 12 + fine * 8 + tread * 12;
    return { color: [value, value + 7, value + 9], height: tread * 0.24 + fine * 0.03, roughness: 0.8 - tread * 0.12 };
  },
  deckPlate(u, v, large, fine) {
    const x = fract(u * 12) - 0.5, y = fract(v * 12) - 0.5;
    const sign = (Math.floor(u * 12) + Math.floor(v * 12)) % 2 ? 1 : -1;
    const ridge = 1 - smooth(0.7, 1, Math.abs(x + sign * y) * 5 + Math.abs(x - sign * y) * 1.6);
    const value = 132 + large * 13 + fine * 12 + ridge * 35;
    return { color: [value, value + 4, value + 5], height: ridge * 0.52, roughness: 0.51 - ridge * 0.14 };
  },
  riprap(_u, _v, large, fine, streak) {
    const value = 101 + large * 37 + fine * 28 + streak * 9;
    return { color: [value + large * 9, value + 3, value - 1], height: fine * 0.41 + large * 0.28, roughness: 0.88 };
  },
  concreteRevetment(u, v, large, fine, streak) {
    const joint = Math.min(Math.abs(u - 0.5), Math.abs(fract(v + 0.25) - 0.5)) < 0.003 ? 1 : 0;
    const stain = smooth(0.39, 0.82, large * 0.58 + streak * 0.42);
    const pit = smooth(0.52, 0.95, fine);
    const value = 159 + large * 30 - stain * 31 - pit * 22 - joint * 39;
    return {
      color: [value + 5, value + 3, value - 1 - stain * 11],
      height: 0.38 + large * 0.17 - pit * 0.34 + fine * 0.16 - joint * 0.35,
      roughness: 0.77 + fine * 0.17,
    };
  },
  equipmentCabinet(u, v, large, fine, streak) {
    const x = Math.abs(u - 0.5);
    const y = Math.abs(v - 0.5);
    const seam = smooth(0.435, 0.452, Math.max(x, y)) * (1 - smooth(0.456, 0.48, Math.max(x, y)));
    const ventArea = (1 - smooth(0.29, 0.33, x)) * smooth(0.54, 0.58, v) * (1 - smooth(0.81, 0.84, v));
    const vent = (1 - smooth(0.11, 0.21, Math.abs(fract(v * 27) - 0.5))) * ventArea;
    const coating = 162 + fine * 9 + large * 13 - streak * 12 - vent * 68 - seam * 26;
    return {
      color: [coating + 11, coating + 15, coating + 14],
      height: 0.38 - 0.34 * vent - 0.23 * seam + fine * 0.035,
      roughness: 0.42 + fine * 0.13 + vent * 0.27,
    };
  },
};

function canvasContext(size: number): CanvasRenderingContext2D | null {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas.getContext('2d');
}

function finishTexture(ctx: CanvasRenderingContext2D, pixels: ImageData): CanvasTexture {
  ctx.putImageData(pixels, 0, 0);
  const texture = new CanvasTexture(ctx.canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

const cache = new Map<string, PbrTextures>();

// The cabinet sides sample the unmarked border. Only the two door faces use the whole plate.
function paintDoor(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.save();
  ctx.scale(size / 512, size / 512);
  ctx.fillStyle = '#404c53';
  for (const y of [92, 374]) {
    ctx.fillRect(28, y, 10, 36);
    ctx.fillStyle = '#788589';
    ctx.fillRect(30, y + 2, 4, 32);
    ctx.fillStyle = '#404c53';
  }
  ctx.fillRect(422, 201, 14, 62);
  ctx.fillStyle = '#ecb83d';
  ctx.strokeStyle = '#26313a';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(239, 77); ctx.lineTo(278, 146); ctx.lineTo(200, 146); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#25323a';
  ctx.beginPath();
  ctx.moveTo(241, 92); ctx.lineTo(227, 119); ctx.lineTo(239, 117);
  ctx.lineTo(234, 135); ctx.lineTo(252, 110); ctx.lineTo(240, 113); ctx.closePath(); ctx.fill();
  ctx.fillRect(172, 155, 135, 37);
  ctx.fillStyle = '#f0f3e8';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('DC / AC', 239, 181);
  ctx.restore();
}

export function createPbrTextures(surface: PbrSurface, size = surface === 'pvSilicon' ? 1024 : 512, seed = 2026): PbrTextures | null {
  if (typeof document === 'undefined') return null;
  if (!Number.isInteger(size) || size < 256 || size > 1024) throw new RangeError('貼圖尺寸無效 / Invalid texture size');

  const key = [surface, size, seed].join('/');
  const cached = cache.get(key);
  if (cached) return cached;
  const albedoCtx = canvasContext(size);
  const normalCtx = canvasContext(size);
  const roughnessCtx = canvasContext(size);
  if (!albedoCtx || !normalCtx || !roughnessCtx) return null;

  const rng = new Mulberry32(seed);
  const large = tileNoise(rng, 9);
  const fine = tileNoise(rng, 67);
  const streak = tileNoise(rng, 31, 4);
  const albedo = albedoCtx.createImageData(size, size);
  const normal = normalCtx.createImageData(size, size);
  const roughness = roughnessCtx.createImageData(size, size);
  const height = new Float32Array(size ** 2);
  const sampleSurface = surfaces[surface];
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const index = y * size + x;
      const sample = sampleSurface(u, v, large(u, v), fine(u, v), streak(u, v));
      height[index] = sample.height;
      const byte = index * 4;
      albedo.data.set(sample.color, byte);
      albedo.data[byte + 3] = 255;
      const rough = sample.roughness * 255;
      roughness.data[byte] = roughness.data[byte + 1] = roughness.data[byte + 2] = rough;
      roughness.data[byte + 3] = 255;
    }
  }

  for (let y = 0; y < size; y++) {
    const nextRow = ((y + 1) % size) * size;
    const previousRow = ((y + size - 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const index = y * size + x;
      const dx = (height[y * size + ((x + size - 1) % size)] - height[y * size + ((x + 1) % size)]) * 2.2;
      const dy = (height[nextRow + x] - height[previousRow + x]) * 2.2;
      const scale = 127.5 / Math.hypot(dx, dy, 1);
      normal.data.set([127.5 + dx * scale, 127.5 + dy * scale, 127.5 + scale, 255], index * 4);
    }
  }

  const map = finishTexture(albedoCtx, albedo);
  map.colorSpace = SRGBColorSpace;
  if (surface === 'equipmentCabinet') paintDoor(albedoCtx, size);
  const textures = { map, normalMap: finishTexture(normalCtx, normal), roughnessMap: finishTexture(roughnessCtx, roughness) };
  cache.set(key, textures);
  return textures;
}

export const SUN_DIRECTION = new Vector3(-0.48, 0.59, -0.64).normalize();

/** 回傳可供 scene.environment 使用的環境貼圖目標。呼叫端負責釋放目標。 */
export function createReservoirIBL(renderer?: WebGLRenderer | null): WebGLRenderTarget | null {
  if (typeof document === 'undefined' || !renderer || typeof renderer.getContext !== 'function') return null;
  const scene = new Scene();
  const geometry = new SphereGeometry(10, 24, 16);
  const material = new ShaderMaterial({
    uniforms: { sunDirection: { value: SUN_DIRECTION } },
    side: BackSide,
    depthTest: false,
    depthWrite: false,
    vertexShader: `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 sunDirection;
      varying vec3 vDirection;
      void main() {
        vec3 direction = normalize(vDirection);
        vec3 haze = vec3(0.80, 0.92, 1.05);
        vec3 sky = mix(haze, vec3(0.23, 0.53, 0.96), smoothstep(0.0, 0.85, direction.y));
        float bank = 1.0 - smoothstep(-0.72, -0.25, direction.z);
        vec3 ground = mix(vec3(0.065, 0.18, 0.24), vec3(0.42, 0.35, 0.23), bank);
        vec3 light = mix(sky, ground, smoothstep(0.0, 0.24, -direction.y));
        float angle = max(dot(direction, sunDirection), 0.0);
        light += vec3(1.0, 0.91, 0.76) * (smoothstep(0.99963, 0.99994, angle) * 38.0 + pow(angle, 78.0) * 1.5);
        gl_FragColor = vec4(light, 1.0);
      }
    `,
  });
  scene.add(new Mesh(geometry, material));
  const generator = new PMREMGenerator(renderer);
  try {
    return generator.fromScene(scene, 0, 0.1, 30, { size: 128 });
  } finally {
    generator.dispose();
    material.dispose();
    geometry.dispose();
  }
}
