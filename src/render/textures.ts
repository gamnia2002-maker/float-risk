import {
  BackSide, CanvasTexture, Mesh, PMREMGenerator, RepeatWrapping, Scene, ShaderMaterial,
  SphereGeometry, SRGBColorSpace, type WebGLRenderer, type WebGLRenderTarget,
} from 'three';
import { Mulberry32 } from '../sim/types';

export type PbrSurface = 'pvSilicon' | 'hdpeFloat' | 'concreteRevetment' | 'equipmentCabinet';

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
    const cellX = Math.abs(fract(u * 6) - 0.5);
    const cellY = Math.abs(fract(v * 10) - 0.5);
    const gap = 1 - smooth(0.451, 0.497, Math.max(cellX, cellY));
    const busbar = (1 - smooth(0.023, 0.097, Math.abs(fract(u * 18) - 0.5))) * gap;
    const fingers = (1 - smooth(0.05, 0.135, Math.abs(fract(v * 42) - 0.5))) * gap;
    const silver = Math.max(busbar * 0.9, fingers * 0.25);
    const grain = large * 10 + fine * 8;
    return {
      color: [mix(10 + grain * gap, 151, silver), mix(17 + (grain + 7) * gap, 169, silver),
        mix(27 + (grain + 17) * gap, 188, silver)],
      height: gap * 0.12 + silver * 0.07 + fine * 0.014,
      roughness: 0.28 + fine * 0.07 + (1 - gap) * 0.22,
    };
  },
  hdpeFloat(u, v, large, fine) {
    const row = Math.floor(v * 12);
    const x = Math.abs(fract(u * 9 + (row % 2) * 0.5) - 0.5);
    const y = Math.abs(fract(v * 12) - 0.5);
    const tread = 1 - smooth(0.2, 0.43, Math.hypot(x * 0.94, y * 1.25));
    const fleck = fine * 10 + large * 9 + tread * 9;
    return {
      color: [47 + fleck, 58 + fleck, 63 + fleck],
      height: tread * 0.56 + fine * 0.07,
      roughness: 0.68 + fine * 0.16 - tread * 0.07,
    };
  },
  concreteRevetment(_u, _v, large, fine, streak) {
    const stain = smooth(0.39, 0.82, large * 0.58 + streak * 0.42);
    const pit = smooth(0.52, 0.95, fine);
    const value = 159 + large * 30 - stain * 59 - pit * 30;
    return {
      color: [value + 5, value + 3, value - 1 - stain * 11],
      height: 0.38 + large * 0.17 - pit * 0.34 + fine * 0.16,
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
  return texture;
}

/** 產生可平鋪的材質貼圖。呼叫端負責釋放貼圖資源。 */
export function createPbrTextures(surface: PbrSurface, size = 256, seed = 2026): PbrTextures | null {
  if (typeof document === 'undefined') return null;
  if (!Number.isInteger(size) || size < 2) throw new RangeError('貼圖尺寸無效 / Invalid texture size');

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
      albedo.data.set([...sample.color, 255], index * 4);
      const rough = sample.roughness * 255;
      roughness.data.set([rough, rough, rough, 255], index * 4);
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
  return { map, normalMap: finishTexture(normalCtx, normal), roughnessMap: finishTexture(roughnessCtx, roughness) };
}

/** 回傳可供 scene.environment 使用的環境貼圖目標。呼叫端負責釋放目標。 */
export function createReservoirIBL(renderer?: WebGLRenderer | null): WebGLRenderTarget | null {
  if (typeof document === 'undefined' || !renderer || typeof renderer.getContext !== 'function') return null;
  const scene = new Scene();
  const geometry = new SphereGeometry(10, 24, 16);
  const material = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDirection;
      void main() {
        vec3 direction = normalize(vDirection);
        vec3 horizon = vec3(0.62, 0.77, 0.82);
        vec3 sky = mix(horizon, vec3(0.16, 0.38, 0.69), smoothstep(0.0, 0.93, direction.y));
        vec3 shore = mix(horizon, vec3(0.09, 0.12, 0.105), smoothstep(0.0, 0.36, -direction.y));
        float sunAngle = max(0.0, dot(direction, normalize(vec3(-0.48, 0.59, -0.64))));
        float sun = pow(sunAngle, 160.0) * 5.0 + pow(sunAngle, 12.0) * 0.24;
        gl_FragColor = vec4(mix(shore, sky, step(0.0, direction.y)) + sun * vec3(1.0, 0.88, 0.67), 1.0);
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
