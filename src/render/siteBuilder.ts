import {
  BoxGeometry, BufferAttribute, Color, CylinderGeometry, DynamicDrawUsage, Euler, InstancedBufferAttribute,
  InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry,
  Quaternion, TorusGeometry, Vector3, type BufferGeometry, type Material, type Scene,
} from 'three';
import { SEABED_Y, SITE_COMPONENTS, SITE_LAYOUT } from '../sim/config';
import type { SimulationSnapshot } from '../sim/engine';
import { Mulberry32, type ComponentDefinition, type ComponentSnapshot, type Vec3 } from '../sim/types';
import { createPbrTextures, type PbrSurface } from './textures';

interface Part {
  asset?: ComponentDefinition;
  matrix: Matrix4;
  color: Color;
}

const normal = new Color('#69c9d4');
const high = new Color('#ffbb59');
const failed = new Color('#ff5849');
const steel = new Color('#aebbc0');
const intact = new Color('white');
const scorched = new Color('#9d6446');
const cracked = new Color('#f5aa61');
const destroyed = new Color('#5e514e');
const detachedMetal = new Color('#819298');
const arc = new Color('#ff8139');
const online = new Color('#3be0a1');
const offline = new Color('#ff5342');
const up = new Vector3(0, 1, 0);

export function buildSite(scene: Scene) {
  const box = new BoxGeometry();
  const pipe = new CylinderGeometry(1, 1, 1, 6);
  const dome = new CylinderGeometry(0.67, 1, 1, 10);
  const ring = new TorusGeometry(1, 0.23, 5, 10);
  const foliage = new CylinderGeometry(0.2, 1, 1, 5);
  const cursor = new Object3D();
  cursor.rotation.order = 'YZX';
  const pose = new Matrix4();
  const composed = new Matrix4();
  const rotation = new Euler(0, 0, 0, 'YZX');
  const orientation = new Quaternion();
  const scale = new Vector3(1, 1, 1);
  const position = new Vector3();
  const a = new Vector3();
  const b = new Vector3();
  const direction = new Vector3();
  const cut = new Vector3();
  const tint = new Color();

  const pbr = (surface: PbrSurface, roughness: number, metalness: number) =>
    new MeshStandardMaterial({
      ...createPbrTextures(surface, surface === 'pvSilicon' ? 256 : 128),
      roughness, metalness,
    });
  const metal = new MeshStandardMaterial({ roughness: 0.61, metalness: 0.28 });
  const matte = new MeshStandardMaterial({ roughness: 0.88 });
  const beacon = new MeshBasicMaterial();
  const concrete = pbr('concreteRevetment', 0.93, 0.02);
  const hdpe = pbr('hdpeFloat', 0.9, 0.04);
  const cabinet = pbr('equipmentCabinet', 0.8, 0.18);
  const silicon = pbr('pvSilicon', 0.8, 0.32);

  const modules = SITE_COMPONENTS.filter(asset => asset.kind === 'module');
  const panelGeometry = new PlaneGeometry(1, 1);
  panelGeometry.rotateX(-Math.PI / 2);
  const heat = new InstancedBufferAttribute(new Float32Array(modules.length), 1).setUsage(DynamicDrawUsage);
  const fracture = new InstancedBufferAttribute(new Float32Array(modules.length), 1).setUsage(DynamicDrawUsage);
  panelGeometry.setAttribute('aHeat', heat);
  panelGeometry.setAttribute('aFracture', fracture);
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
      float fissure = (1.0 - smoothstep(0.004, 0.014, min(seam, branch))) * vDamage.y;
      diffuseColor.rgb *= 1.0 - fissure * 0.72;
      totalEmissiveRadiance += vDamage.x * hot * vec3(0.95, 0.28, 0.025)
        + fissure * vec3(0.09, 0.065, 0.045);`);
  };

  type Batch = { geometry: BufferGeometry; material: Material; parts: Part[] };
  const batches = new Map<string, Batch>();
  function add(key: string, geometry: BufferGeometry, material: Material, asset: Part['asset'], color: string,
    x: number, y: number, z: number, w: number, h: number, d: number, rx = 0, ry = 0, rz = 0): void {
    let batch = batches.get(key);
    if (!batch) {
      batch = { geometry, material, parts: [] };
      batches.set(key, batch);
    }
    cursor.position.set(x, y, z);
    cursor.rotation.set(rx, ry, rz);
    cursor.scale.set(w, h, d);
    cursor.updateMatrix();
    batch.parts.push({ asset, matrix: cursor.matrix.clone(), color: new Color(color) });
  }
  function block(asset: Part['asset'], color: string, x: number, y: number, z: number,
    w: number, h: number, d: number, rx = 0, ry = 0, rz = 0): void {
    add('boxes', box, metal, asset, color, x, y, z, w, h, d, rx, ry, rz);
  }
  function cylinder(asset: Part['asset'], color: string, x: number, y: number, z: number,
    radius: number, height: number, rx = 0, rz = 0): void {
    add('pipes', pipe, metal, asset, color, x, y, z, radius, height, radius, rx, 0, rz);
  }
  function hoop(asset: Part['asset'], color: string, x: number, y: number, z: number, radius: number, rx = 0): void {
    add('rings', ring, metal, asset, color, x, y, z, radius, radius, radius, rx);
  }
  function deck(asset: ComponentDefinition, width: number, length: number, y = 0): void {
    for (const x of [-width * 0.35, 0, width * 0.35]) {
      add('floats', box, hdpe, asset, '#8fb1bc', x, y - 0.17, 0, width * 0.29, 0.48, length * 0.98);
    }
    block(asset, '#697982', 0, y + 0.06, 0, width, 0.14, length);
    for (let z = -length / 2 + 0.13; z < length / 2; z += 0.34) {
      block(asset, '#899590', 0, y + 0.14, z, width - 0.08, 0.025, 0.03);
    }
  }
  function housing(asset: ComponentDefinition, w: number, h: number, d: number, color: string): void {
    add('housings', box, cabinet, asset, color, 0, 0, 0, w, h, d);
    block(asset, '#d0d6ca', 0, h / 2 + 0.04, 0, w + 0.1, 0.08, d + 0.12);
    block(asset, '#495658', 0, -h / 2 + 0.06, 0, w + 0.04, 0.12, d + 0.05);
    block(asset, '#709099', -w * 0.24, h * 0.19, d / 2 + 0.012, w * 0.23, 0.1, 0.022);
    block(asset, '#485359', w * 0.32, -0.03, d / 2 + 0.018, 0.055, h * 0.22, 0.035);
    for (let i = 0; i < 4; i++) {
      block(asset, '#6b7776', 0, -h * 0.2 + i * 0.043, d / 2 + 0.012, w * 0.43, 0.017, 0.022);
    }
  }

  for (const asset of SITE_COMPONENTS) {
    switch (asset.kind) {
      case 'module': {
        const tilt = asset.tiltDeg! * Math.PI / 180;
        const { moduleWidth: w, moduleLength: d } = SITE_LAYOUT;
        add('silicon', panelGeometry, silicon, asset, '#ffffff', 0, 0.038, 0, w, 1, d, tilt);
        block(asset, '#a6bbc0', 0, 0, 0, w + 0.039, 0.069, d + 0.035, tilt);
        for (const side of [-1, 1]) block(asset, '#464f55', side * w / 2, 0.023, 0, 0.045, 0.07, 0.19);
        break;
      }
      case 'unit':
        deck(asset, 9.2, 7.2);
        for (const x of [-4.27, 4.27]) {
          for (const z of [-3, 0, 3]) block(asset, '#d1a546', x, 0.155, z, 0.15, 0.026, 0.48);
        }
        for (let row = 0; row < 4; row++) {
          const z = (row - 1.5) * 1.75;
          block(asset, '#92a5a9', 0, 0.33, z - 0.55, 8.18, 0.09, 0.084);
          block(asset, '#758990', 0, 0.25, z + 0.55, 8.18, 0.085, 0.08);
          for (const x of [-3.48, 0, 3.48]) block(asset, '#6a7779', x, 0.24, z - 0.55, 0.08, 0.31, 0.09);
        }
        break;
      case 'serviceFloat':
        deck(asset, 1.8, 1.8);
        break;
      case 'combiner':
        housing(asset, 0.82, 0.88, 0.55, '#d8e2d4');
        break;
      case 'inverter':
        deck(asset, 4.5, 3, -0.43);
        housing(asset, 2.45, 1.21, 1.04, '#f0ead6');
        for (const x of [-2.12, 2.12]) block(asset, '#dba445', x, 0.08, 0, 0.075, 1.06, 0.075);
        add('beacons', dome, beacon, asset, '#ffffff', 1.05, 0.72, 0, 0.125, 0.18, 0.125);
        break;
      case 'station':
        add('concrete', box, concrete, asset, '#e4dfd4', 0, -0.14, 0, 12.9, 0.28, 10.1);
        block(asset, '#4a4b45', -2.52, 0.012, 1.88, 1.63, 0.04, 5.95);
        block(asset, '#74716a', -2.52, 0.035, 1.88, 1.36, 0.04, 5.95);
        for (let i = 0; i < 16; i++) block(asset, '#585953', -2.52, 0.06, i * 0.36 - 0.93, 1.3, 0.018, 0.026);
        for (let x = -5.7; x <= 5.7; x += 2.28) {
          block(asset, '#887653', x, 0.018, 0, 0.038, 0.03, 8.8);
        }
        for (const z of [-4.4, -1.2, 2.3, 4.4]) block(asset, '#887653', 0, 0.018, z, 11.4, 0.03, 0.04);
        for (const x of [-5.5, 5.5]) {
          for (const z of [-4, -2, 0, 2, 4]) block(asset, '#6c7978', x, 0.58, z, 0.065, 1.16, 0.065);
          for (const y of [0.27, 0.66, 1.13]) block(asset, '#8d9b94', x, y, 0, 0.05, 0.04, 8);
        }
        break;
      case 'lvSwitchgear':
      case 'mvSwitchgear':
        housing(asset, 1.56, 1.54, 0.8, asset.kind === 'lvSwitchgear' ? '#dbe2cc' : '#b6c5bf');
        block(asset, '#636f68', 0, 0, 0.418, 0.032, 1.45, 0.036);
        break;
      case 'transformer':
        block(asset, '#607373', 0, 0.21, 0, 1.65, 1.22, 1.18);
        for (let i = 0; i < 9; i++) block(asset, '#8a9a94', (i - 4) * 0.17, 0.19, 0.72, 0.053, 0.94, 0.42);
        for (const x of [-0.54, 0, 0.54]) {
          cylinder(asset, '#5b4540', x, 1.03, 0, 0.072, 0.47);
          for (let j = 0; j < 4; j++) cylinder(asset, '#8e6152', x, 0.88 + j * 0.095, 0, 0.14, 0.035);
        }
        break;
      case 'gridTie':
        for (const x of [-0.88, 0.88]) block(asset, '#697c83', x, 1.12, 0, 0.12, 3, 0.12);
        block(asset, '#758589', 0, 2.55, 0, 2.14, 0.15, 0.145);
        for (const x of [-0.62, 0, 0.62]) cylinder(asset, '#836455', x, 2.77, 0, 0.09, 0.33);
        break;
      case 'scada':
        housing(asset, 2.55, 1.9, 1.86, '#e5e5d8');
        block(asset, '#486b79', -0.48, 0.22, 0.95, 0.86, 0.46, 0.027);
        block(asset, '#657b7a', 0.62, -0.18, 0.95, 0.61, 1.44, 0.027);
        break;
      case 'lightningProtection':
        cylinder(asset, '#bcc8c5', 0, -0.13, 0, 0.065, 4.35);
        cylinder(asset, '#c6aa67', 0, 2.12, 0, 0.023, 0.68);
        break;
      case 'seabedAnchor':
      case 'shoreAnchor': {
        const shore = asset.kind === 'shoreAnchor';
        add('concrete', box, concrete, asset, '#b9b5a3', 0, 0.29, 0, shore ? 0.85 : 1.93, 0.58, shore ? 0.88 : 1.46);
        block(asset, '#6b7e7c', 0, 0.6, 0, 0.43, 0.07, 0.38);
        hoop(asset, '#8db5b6', 0, 0.72, 0, 0.22);
        break;
      }
      case 'buoy':
        add('buoys', dome, matte, asset, '#e59139', 0, -0.03, 0, 0.39, 0.34, 0.39);
        cylinder(asset, '#efb748', 0, 0.22, 0, 0.055, 0.43);
        cylinder(asset, '#ece8d7', 0, 0.41, 0, 0.085, 0.06);
        break;
      case 'weatherStation':
        add('floats', box, hdpe, asset, '#a9c0be', 0, -2.7, 0, 1.7, 0.46, 1.65);
        cylinder(asset, '#a2b6be', 0, -1.16, 0, 0.06, 2.8);
        block(asset, '#bacad0', 0.23, -0.37, 0, 0.5, 0.07, 0.15);
        add('buoys', dome, matte, asset, '#d4e4e1', 0.4, -0.28, 0, 0.097, 0.14, 0.097);
        block(asset, '#d6e3d9', 0.68, -2.12, 0.48, 0.18, 1.65, 0.1);
        for (let j = 0; j < 7; j++) block(asset, '#394f58', 0.68, -2.84 + j * 0.21, 0.54, j % 2 ? 0.08 : 0.15, 0.025, 0.025);
        break;
      case 'gangway':
        block(asset, '#909e9e', 0, 0.025, 0, 1.22, 0.12, 18.04, 0.048);
        for (const x of [-0.61, 0.61]) {
          for (const y of [0.51, 0.98]) block(asset, '#b9c4c0', x, y, 0, 0.052, 0.055, 18, 0.048);
          for (let z = -8.8; z < 9; z += 1.75) block(asset, '#a4aeaa', x, 0.52 - z * 0.048, z, 0.048, 0.98, 0.048);
        }
        for (const z of [-5, 5]) hoop(asset, '#f07b38', 0.63, 0.78 - z * 0.048, z, 0.29);
        break;
      case 'cableBridge':
        for (let x = -11.6; x <= 11.7; x += 0.8) block(asset, '#859a94', x, 0, 0, 0.76, 0.32, 0.98);
        for (const x of [-11.6, 0, 11.6]) {
          const side = x === 0 ? -1 : 1;
          for (let i = 1; i <= 7; i++) block(asset, '#859a94', x, 0, i * 0.82 * side, 1.04, 0.32, 0.77);
        }
        break;
    }
  }

  const floor = buildReservoir();
  function buildReservoir(): Mesh {
    const random = new Mulberry32(508);
    const bed = new PlaneGeometry(260, 252, 75, 72);
    bed.rotateX(-Math.PI / 2);
    const vertices = bed.attributes.position;
    const colors = new Float32Array(vertices.count * 3);
    const mud = new Color('#526450');
    const sand = new Color('#9d9979');
    for (let i = 0; i < vertices.count; i++) {
      const x = vertices.getX(i);
      const z = vertices.getZ(i);
      const ripple = Math.sin(x * 0.18) * Math.cos(z * 0.21);
      vertices.setY(i, SEABED_Y - 0.2 + ripple * 0.15);
      tint.copy(mud).lerp(sand, 0.25 + ripple * 0.16 + random.next() * 0.22).toArray(colors, i * 3);
    }
    bed.setAttribute('color', new BufferAttribute(colors, 3));
    bed.computeVertexNormals();
    const floor = new Mesh(bed, new MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    scene.add(floor);

    // Sloped riprap and a straight concrete crest follow the shore anchor survey line.
    add('concrete', box, concrete, undefined, '#c3c2aa', 0, -0.95, -38.2, 230, 3.8, 5.3, -0.42);
    add('concrete', box, concrete, undefined, '#c6c3ab', 0, 0.46, -40, 230, 1.05, 4.5);
    block(undefined, '#687c61', 0, -0.03, -81, 235, 2, 79);
    block(undefined, '#8c8a7a', 0, 0.99, -51, 230, 0.11, 6.8);
    for (let x = -110; x <= 110; x += 2.7) {
      block(undefined, '#9d9e8c', x, 0.56, -36.96, 2.65, 0.19, 0.49, -0.3);
      block(undefined, '#c3bb94', x, 1.062, -51, 1.34, 0.012, 0.067);
    }
    for (let i = 0; i < 216; i++) {
      const x = (random.next() - 0.5) * 230;
      const z = -37.8 + random.next() * 2.3;
      const size = 0.34 + random.next() * 0.72;
      const y = -0.35 + (-z - 35.5) * 0.38;
      block(undefined, i % 2 ? '#898c7d' : '#a5a393', x, y, z, size, size * 0.58, size, 0.48, random.next() * 6, 0.52);
    }
    for (let i = 0; i < 108; i++) {
      const x = (random.next() - 0.5) * 224;
      const z = -57 - random.next() * 55;
      const h = 1.6 + random.next() * 4.4;
      cylinder(undefined, '#665d45', x, 1 + h * 0.25, z, h * 0.062, h * 0.5);
      add('foliage', foliage, matte, undefined, ['#536d52', '#6b815a', '#425f4e'][i % 3],
        x, 1 + h * 0.72, z, h * 0.36, h, h * 0.36, 0.12, random.next() * 6);
    }
    const buoys = SITE_COMPONENTS.filter(asset => asset.kind === 'buoy');
    for (let index = 0; index < buoys.length; index++) {
      const asset = buoys[index];
      const next = buoys[(index + 1) % buoys.length];
      const dx = next.position.x - asset.position.x;
      const dz = next.position.z - asset.position.z;
      for (let i = 1; i <= 5; i++) {
        block(asset, i % 2 === 0 ? '#a47a43' : '#c39c62',
          dx * i / 6, -0.19, dz * i / 6, 0.15, 0.16, Math.hypot(dx, dz) / 6 - 0.09,
          0, Math.atan2(dx, dz));
      }
    }
    return floor;
  }

  const tracked = new Map<string, ComponentSnapshot>();
  const pickIds = new Map<Object3D, (string | undefined)[]>();
  const pickables: Object3D[] = [];
  const moving: { mesh: InstancedMesh; parts: Part[]; key: string }[] = [];
  for (const [key, batch] of batches) {
    const mesh = new InstancedMesh(batch.geometry, batch.material, batch.parts.length);
    mesh.name = key;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    batch.parts.forEach((part, i) => {
      if (part.asset) {
        const { x, y, z } = part.asset.position;
        pose.makeTranslation(x, y, z).multiply(part.matrix);
        mesh.setMatrixAt(i, pose);
      } else mesh.setMatrixAt(i, part.matrix);
      mesh.setColorAt(i, part.color);
    });
    mesh.instanceColor?.setUsage(DynamicDrawUsage);
    scene.add(mesh);
    pickables.push(mesh);
    pickIds.set(mesh, batch.parts.map(part => part.asset?.id));
    moving.push({ mesh, parts: batch.parts, key });
  }
  pickables.push(floor);

  const moorings = SITE_COMPONENTS.filter(asset => asset.kind === 'mooringLine');
  const trunks = SITE_COMPONENTS.filter(asset => asset.kind === 'acTrunk');
  const mooringParts = 10;
  const cableParts = 8;
  const lines = new InstancedMesh(pipe, metal, moorings.length * mooringParts + trunks.length * cableParts + 24 * 2);
  lines.name = 'Dynamic structural connections';
  lines.frustumCulled = false;
  lines.instanceMatrix.setUsage(DynamicDrawUsage);
  scene.add(lines);
  pickables.push(lines);
  const lineIds: (string | undefined)[] = [];
  for (const asset of moorings) for (let i = 0; i < mooringParts; i++) lineIds.push(asset.id);
  for (const asset of trunks) for (let i = 0; i < cableParts; i++) lineIds.push(asset.id);
  for (let i = 0; i < 24 * 2; i++) lineIds.push(undefined);
  pickIds.set(lines, lineIds);

  const weather = SITE_COMPONENTS.find(asset => asset.kind === 'weatherStation')!;
  const rotor = new Object3D();
  rotor.position.set(weather.position.x, weather.position.y + 0.3, weather.position.z);
  const rotorParts = new InstancedMesh(dome, matte, 6);
  for (let i = 0; i < 3; i++) {
    const angle = i * Math.PI * 2 / 3;
    cursor.position.set(Math.sin(angle) * 0.22, 0, Math.cos(angle) * 0.22);
    cursor.rotation.set(Math.PI / 2, angle, 0, 'YXZ');
    cursor.scale.set(0.026, 0.45, 0.026);
    cursor.updateMatrix();
    rotorParts.setMatrixAt(i, cursor.matrix);
    cursor.position.set(Math.sin(angle) * 0.45, 0.035, Math.cos(angle) * 0.45);
    cursor.rotation.set(0, 0, 0);
    cursor.scale.set(0.103, 0.155, 0.103);
    cursor.updateMatrix();
    rotorParts.setMatrixAt(i + 3, cursor.matrix);
  }
  rotor.add(rotorParts);
  scene.add(rotor);
  pickables.push(rotorParts);
  pickIds.set(rotorParts, Array<string>(6).fill(weather.id));

  function section(index: number, start: Vector3, end: Vector3, width: number, color: Color): void {
    direction.subVectors(end, start);
    const length = direction.length();
    orientation.setFromUnitVectors(up, direction.normalize());
    position.copy(start).lerp(end, 0.5);
    scale.set(width, length, width);
    lines.setMatrixAt(index, composed.compose(position, orientation, scale));
    lines.setColorAt(index, color);
  }
  function interpolatePath(start: Vec3, end: Vec3, t: number, sag: number, out: Vector3): void {
    out.set(
      start.x + (end.x - start.x) * t,
      start.y + (end.y - start.y) * t - sag * Math.sin(Math.PI * t),
      start.z + (end.z - start.z) * t,
    );
  }
  function updateConnections(snapshot: SimulationSnapshot, xray: number): void {
    let index = 0;
    for (const definition of moorings) {
      const state = tracked.get(definition.id)!;
      const [start, end] = state.path!;
      const snapped = state.physicalState.snapped;
      const load = state.physicalState.tension / 1.5;
      tint.copy(steel).lerp(normal, 0.55 + xray * 0.45).lerp(high, Math.max(0, (load - 0.34) / 0.66));
      if (snapped) tint.copy(failed);
      for (let i = 0; i < 8; i++) {
        const t = i / 8;
        const startT = snapped ? (t < 0.5 ? t * 0.53 : 0.66 + (t - 0.5) * 0.68) : t;
        const endT = startT + (snapped ? (i < 4 ? 0.53 : 0.68) : 1) / 8;
        const sag = snapped ? 2.4 : 0.53 * (1 - Math.min(1, load));
        interpolatePath(start, end, startT, sag, a);
        interpolatePath(start, end, endT, sag, b);
        a.y += startT * 0.66;
        b.y += endT * 0.66;
        section(index++, a, b, 0.055 + xray * 0.062, tint);
      }
      interpolatePath(start, end, 0.025, 0, a);
      interpolatePath(start, end, 0.13, 0, b);
      section(index++, a, b, 0.115 + xray * 0.045, tint);
      interpolatePath(start, end, 0.94, 0, a);
      interpolatePath(start, end, 1, 0, b);
      a.y += 0.62;
      b.y += 0.66;
      section(index++, a, b, 0.14, tint);
    }
    for (const definition of trunks) {
      const state = tracked.get(definition.id)!;
      const snapped = state.physicalState.snapped;
      tint.set(snapped ? '#f4774a' : '#252d34');
      const path = state.path!;
      for (let i = 0; i < path.length - 1; i++) {
        const start = path[i];
        const end = path[i + 1];
        const split = snapped && i === 1;
        interpolatePath(start, end, 0, 0, a);
        interpolatePath(start, end, split ? 0.36 : 0.5, 0, b);
        if (split) b.y -= 1.2;
        section(index++, a, b, 0.115, tint);
        interpolatePath(start, end, split ? 0.64 : 0.5, 0, a);
        interpolatePath(start, end, 1, 0, b);
        if (split) a.y -= 0.9;
        section(index++, a, b, 0.115, tint);
      }
    }
    for (const link of snapshot.structuralLinks) {
      if (link.kind !== 'coupler') continue;
      const from = tracked.get(link.from)!;
      const to = tracked.get(link.to)!;
      const span = from.position.x === to.position.x ? SITE_LAYOUT.unitLength : SITE_LAYOUT.unitWidth;
      const inset = span / (2 * link.restLength);
      interpolatePath(from.worldPos, to.worldPos, inset, 0, a);
      interpolatePath(from.worldPos, to.worldPos, 1 - inset, 0, b);
      a.y += 0.09;
      b.y += 0.09;
      if (link.snapped) {
        cut.copy(a).lerp(b, 0.27);
        cut.y -= 0.28;
        section(index++, a, cut, 0.11, failed);
        cut.copy(b).lerp(a, 0.27);
        cut.y -= 0.28;
        section(index++, b, cut, 0.11, failed);
      } else {
        cut.copy(a).lerp(b, 0.34);
        section(index++, a, cut, 0.16, steel);
        section(index++, cut, b, 0.097, steel);
      }
    }
    lines.count = index;
    lines.instanceMatrix.needsUpdate = true;
    lines.instanceColor!.needsUpdate = true;
    lines.boundingSphere = null;
  }

  function update(snapshot: SimulationSnapshot, xray: number): void {
    for (const component of snapshot.components) tracked.set(component.id, component);
    for (const { mesh, parts, key } of moving) {
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (!part.asset) continue;
        const { worldPos, transform, physicalState: damage, electricalState } = tracked.get(part.asset.id)!;
        const detached = part.asset.kind === 'module' && Math.hypot(transform.offsetX, transform.offsetZ) > 0.6;
        position.set(worldPos.x, worldPos.y, worldPos.z);
        rotation.set(transform.tiltX + (detached ? -0.43 : 0), transform.rotY + (detached ? 0.25 : 0), transform.tiltZ);
        orientation.setFromEuler(rotation);
        scale.set(1, 1, 1);
        if (damage.melted) scale.y = 0.77;
        if (key === 'silicon' && damage.shattered) scale.set(0.91, 1, 0.91);
        pose.compose(position, orientation, scale);
        composed.multiplyMatrices(pose, part.matrix);
        mesh.setMatrixAt(i, composed);
        const stateColor = damage.burning ? arc : damage.melted ? scorched : detached ? detachedMetal
          : damage.severity === 'destroyed' ? destroyed : damage.hotSpot ? cracked
            : damage.severity === 'major' ? scorched : intact;
        tint.copy(part.color).multiply(stateColor);
        if (key === 'beacons') tint.copy(electricalState.status === 'online' ? online
          : electricalState.status === 'degraded' ? high : offline);
        mesh.setColorAt(i, tint);
        if (key === 'silicon') {
          heat.setX(i, damage.burning ? 1.2 : damage.hotSpot ? 0.49 : damage.severity === 'major' ? 0.18 : 0);
          fracture.setX(i, damage.shattered ? 1 : damage.microCracked ? 0.73 : 0);
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
      mesh.boundingSphere = null;
    }
    heat.needsUpdate = true;
    fracture.needsUpdate = true;
    updateConnections(snapshot, xray);
  }

  return {
    pickables,
    pickIds,
    update,
    updateConnections,
    animateWeather: (rotationY: number) => { rotor.rotation.y = rotationY; },
  };
}
