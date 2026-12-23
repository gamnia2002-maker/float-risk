import { MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, ShaderMaterial, Vector2 } from 'three';
import { createPbrTextures, type PbrSurface } from './TextureFactory';

export function createMaterialLibrary() {
  const pbr = (surface: PbrSurface, roughness: number, metalness: number) =>
    new MeshStandardMaterial({ ...createPbrTextures(surface), roughness, metalness });
  const silicon = new MeshPhysicalMaterial({
    ...createPbrTextures('pvSilicon'), roughness: 0.96, metalness: 0.14,
    clearcoat: 0.85, clearcoatRoughness: 0.12, normalScale: new Vector2(0.28, 0.28),
  });
  silicon.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      attribute float aHeat;
      attribute float aFracture;
      varying vec2 vPanel;
      varying vec2 vDamage;`).replace('#include <uv_vertex>', `#include <uv_vertex>
      vPanel = uv;
      vDamage = vec2(aHeat, aFracture);`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vPanel;
      varying vec2 vDamage;`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      vec2 p = vPanel - vec2(0.56, 0.42);
      float hot = exp(-dot(p, p) * 39.0);
      float seam = abs(p.y - p.x * 0.8 - sin(vPanel.x * 38.0) * 0.027);
      float branch = abs(p.y + p.x * 0.67 + sin(vPanel.y * 25.0) * 0.032);
      float fork = abs(seam - 0.19 * max(0.0, p.x) - sin(p.x * 88.0) * 0.008);
      float width = max(0.0025, fwidth(p.x) * 0.72);
      float fissure = (1.0 - smoothstep(width, width * 2.3, min(fork, min(seam, branch)))) * vDamage.y;
      diffuseColor.rgb *= 1.0 - clamp(fissure * 0.82 + hot * vDamage.x * 0.78, 0.0, 0.97);
      diffuseColor.rgb += vec3(0.19, 0.23, 0.25) * fissure;
      totalEmissiveRadiance += vDamage.x * hot * vec3(0.95, 0.28, 0.025)
        + fissure * vec3(0.09, 0.065, 0.045);`);
  };

  const aluminum = pbr('aluminum', 0.92, 0.76);
  const hardware = aluminum.clone();
  hardware.vertexColors = true;
  const armor = new MeshStandardMaterial({ roughness: 0.65, metalness: 0.25 });
  armor.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      varying vec2 vJacket;`).replace('#include <uv_vertex>', `#include <uv_vertex>
      vJacket = uv;`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vJacket;`).replace('#include <color_fragment>', `#include <color_fragment>
      float stripe = 1.0 - smoothstep(0.028, 0.045, abs(fract(vJacket.y + 0.28) - 0.5));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.23, 0.028), stripe * 0.86);`);
  };
  const contactShadow = new ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { opacity: { value: 0.35 } },
    vertexShader: `
      varying vec2 vOffset;
      varying float vStrength;
      void main() {
        vOffset = uv * 2.0 - 1.0;
        vStrength = instanceColor.r;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float opacity;
      varying float vStrength;
      varying vec2 vOffset;
      void main() {
        float d = length(max(abs(vOffset) - vec2(0.62), 0.0));
        gl_FragColor = vec4(0.012, 0.055, 0.068, (1.0 - smoothstep(0.0, 0.38, d)) * opacity * vStrength);
        #include <colorspace_fragment>
      }`,
  });
  return {
    silicon, aluminum, hardware, armor, contactShadow,
    hdpe: pbr('hdpeFloat', 0.98, 0.01), walkway: pbr('walkway', 0.96, 0.015),
    deck: pbr('deckPlate', 0.98, 0.66), cabinet: pbr('equipmentCabinet', 0.94, 0.24),
    concrete: pbr('concreteRevetment', 1, 0.015), riprap: pbr('riprap', 1, 0.02),
    transformer: new MeshStandardMaterial({ color: '#536565', roughness: 0.46, metalness: 0.52 }),
    porcelain: new MeshStandardMaterial({ roughness: 0.19, metalness: 0 }),
    cable: new MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }),
    matte: new MeshStandardMaterial({ roughness: 0.92 }),
    bark: new MeshStandardMaterial({ roughness: 0.96 }),
    foliage: new MeshStandardMaterial({ vertexColors: true, roughness: 0.96 }),
    beacon: new MeshBasicMaterial({ toneMapped: false }),
  };
}
