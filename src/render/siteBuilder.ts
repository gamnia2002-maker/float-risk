import {
  BufferAttribute, Color, CylinderGeometry, DynamicDrawUsage, Euler, InstancedBufferAttribute,
  InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Object3D, PlaneGeometry,
  Quaternion, TorusGeometry, Vector3, type BufferGeometry, type Material, type Scene,
} from 'three';
import { SEABED_Y, SITE_COMPONENTS, SITE_LAYOUT } from '../sim/config';
import type { SimulationSnapshot } from '../sim/engine';
import { Mulberry32, type ComponentDefinition, type ComponentSnapshot, type Vec3 } from '../sim/types';
import { createDiagnosticOverlay, DIAGNOSTIC_COLORS } from './diagnosticOverlay';
import { createMaterialLibrary } from './assets/MaterialLibrary';
import { armoredTrunk, createGeometryLibrary, reservoirGround } from './assets/GeometryLibrary';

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
  const g = createGeometryLibrary(SITE_LAYOUT.moduleWidth, SITE_LAYOUT.moduleLength);
  const m = createMaterialLibrary();
  const { box, pipe } = g;
  const { aluminum: metal, matte, beacon, concrete, hdpe, cabinet, silicon } = m;
  const dome = new CylinderGeometry(0.67, 1, 1, 10);
  const ring = new TorusGeometry(1, 0.23, 4, 9);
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

  const modules = SITE_COMPONENTS.filter(asset => asset.kind === 'module');
  const panelGeometry = g.module.cells;
  const heat = new InstancedBufferAttribute(new Float32Array(modules.length), 1).setUsage(DynamicDrawUsage);
  const fracture = new InstancedBufferAttribute(new Float32Array(modules.length), 1).setUsage(DynamicDrawUsage);
  panelGeometry.setAttribute('aHeat', heat);
  panelGeometry.setAttribute('aFracture', fracture);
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
    const platform = asset.kind === 'inverter';
    for (const x of [-width * 0.35, 0, width * 0.35]) {
      add('reinforcedFloats', g.reinforcedPontoon, hdpe, asset, '#d4dcdf', x, y - 0.17, 0, width * 0.29, 0.5, length);
    }
    const rows = Math.ceil(length / 1.25), cols = Math.ceil(width / 1.3);
    for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
      add(platform ? 'deck' : 'walkway', box, platform ? m.deck : m.walkway, asset, '#eff2ef',
        width * ((col + 0.5) / cols - 0.5), y + 0.09, length * ((row + 0.5) / rows - 0.5),
        width / cols - 0.012, 0.13, length / rows - 0.014);
    }
    for (const x of [-1, 1]) for (const z of [-1, 1]) {
      cylinder(asset, '#b8bfc2', x * (width / 2 - 0.12), y + 0.165, z * (length / 2 - 0.12), 0.055, 0.033);
    }
  }
  function housing(asset: ComponentDefinition, w: number, h: number, d: number, color: string, center: number): void {
    add('housings', g.cabinet, cabinet, asset, color, 0, center, 0, w, h, d);
    add('cabinetHardware', g.cabinetHardware, m.hardware, asset, '#ffffff', 0, center, 0, w, h, d);
    add('beacons', dome, beacon, asset, '#ffffff', -0.30 * w, center + 0.33 * h, 0.544 * d,
      0.049 * w, 0.028, 0.028, Math.PI / 2);
    if (asset.kind === 'inverter' || asset.kind === 'combiner') {
      add('cableLoom', g.loom, m.cable, asset, '#ffffff', 0, center, 0, w, h, d);
    }
  }

  for (const asset of SITE_COMPONENTS) {
    switch (asset.kind) {
      case 'module': {
        const tilt = asset.tiltDeg! * Math.PI / 180;
        add('silicon', panelGeometry, silicon, asset, '#ffffff', 0, 0, 0, 1, 1, 1, tilt);
        add('frames', g.module.frame, metal, asset, '#f1f6f8', 0, 0, 0, 1, 1, 1, tilt);
        add('clamps', g.module.fittings, m.hardware, asset, '#ffffff', 0, 0, 0, 1, 1, 1, tilt);
        break;
      }
      case 'unit':
        deck(asset, 9.2, 7.2);
        for (const x of [-4.27, 4.27]) {
          for (const z of [-3, 0, 3]) block(asset, '#d1a546', x, 0.155, z, 0.15, 0.026, 0.48);
        }
        for (let row = 0; row < 4; row++) {
          const z = (row - 1.5) * 1.75;
          block(asset, '#92a5a9', 0, 0.47, z - 0.55, 8.18, 0.09, 0.084);
          block(asset, '#758990', 0, 0.28, z + 0.55, 8.18, 0.085, 0.08);
          for (const x of [-3.48, 0, 3.48]) {
            block(asset, '#6a7779', x, 0.29, z - 0.55, 0.08, 0.28, 0.09);
            block(asset, '#6a7779', x, 0.20, z + 0.55, 0.08, 0.10, 0.09);
          }
        }
        break;
      case 'string':
        add('stringHarness', g.stringHarness, m.cable, asset, '#ffffff', 0, 0.058, -0.64, 1, 1, 1);
        for (const x of [-3.15, -1.6, 1.6, 3.15]) {
          block(asset, '#77838b', x, 0.089, -0.64, 0.036, 0.032, 0.134);
        }
        break;
      case 'serviceFloat':
        deck(asset, 1.8, 1.8);
        break;
      case 'combiner':
        housing(asset, 0.82, 0.72, 0.55, '#eff3f1', 0.07);
        break;
      case 'inverter':
        deck(asset, 4.5, 3, -0.43);
        housing(asset, 2.45, 1.35, 1.04, '#fffae8', 0.73);
        for (const x of [-0.97, 0.97]) block(asset, '#667984', x, -0.11, 0, 0.14, 0.34, 0.91);
        for (const x of [-2, 2]) for (const z of [-1.30, 1.30]) {
          cylinder(asset, '#efae45', x, 0.14, z, 0.067, 0.84);
          cylinder(asset, '#383b3d', x, 0.41, z, 0.069, 0.11);
        }
        break;
      case 'station':
        // Split the slab around the trench so the gaps between covers have real depth.
        add('concrete', box, concrete, asset, '#e4dfd4', -4.84, -0.14, 0, 3.22, 0.28, 10.1);
        add('concrete', box, concrete, asset, '#e4dfd4', 2.32, -0.14, 0, 8.26, 0.28, 10.1);
        add('concrete', box, concrete, asset, '#e4dfd4', -2.52, -0.14, -3.05, 1.42, 0.28, 4);
        add('concrete', box, concrete, asset, '#e4dfd4', -2.52, -0.14, 4.91, 1.42, 0.28, 0.28);
        block(asset, '#343e43', -2.52, -0.072, 1.86, 1.42, 0.018, 5.82);
        for (let i = 0; i < 31; i++)
          block(asset, '#899297', -2.52, -0.006, -0.96 + i * 0.188, 1.42, 0.036, 0.125);
        for (let x = -5.7; x <= 5.7; x += 2.28) {
          block(asset, '#887653', x, 0.018, 0, 0.038, 0.03, 8.8);
        }
        for (const z of [-4.4, -1.2, 2.3, 4.4]) block(asset, '#887653', 0, 0.018, z, 11.4, 0.03, 0.04);
        for (const x of [-5.5, 5.5]) {
          for (const z of [-4, -2, 0, 2, 4]) block(asset, '#6c7978', x, 0.58, z, 0.065, 1.16, 0.065);
          for (const y of [0.27, 0.66, 1.13]) block(asset, '#8d9b94', x, y, 0, 0.05, 0.04, 8);
        }
        for (const z of [-4, 4]) {
          for (let i = 0; i <= 44; i++) {
            const x = (i - 22) * 0.25;
            if (z > 0 && Math.abs(x - 1.5) < 1.01) continue;
            block(asset, '#79888f', x, 0.61, z, 0.039, 1.22, 0.043);
          }
          for (const y of [0.27, 0.96]) {
            block(asset, '#a5b3b9', 0, y, z, 11, 0.052, 0.04);
          }
        }
        for (const x of [-5.5, 5.5]) for (let i = 0; i < 26; i++)
          block(asset, '#87939b', x, 0.61, (i - 12.5) * 0.30, 0.043, 1.22, 0.039);
        // Inset two-leaf maintenance gate, with centre latch and diagonal braces.
        for (const x of [1, 2]) {
          for (const offset of [-0.32, -0.10, 0.12, 0.34]) block(asset, '#85939b', x + offset, 0.6, 4.02, 0.032, 1.18, 0.036);
          block(asset, '#72838b', x, 0.61, 4.02, 1.38, 0.048, 0.043, 0, 0, x === 1 ? 0.76 : -0.76);
          block(asset, '#788a93', x + (x === 1 ? 0.48 : -0.48), 0.61, 4.02, 0.045, 1.24, 0.05);
        }
        break;
      case 'lvSwitchgear':
      case 'mvSwitchgear':
        add('concrete', box, concrete, asset, '#dedcce', 0, -0.11, 0, 1.9, 0.23, 1.1);
        housing(asset, 1.56, 1.54, 0.8, asset.kind === 'lvSwitchgear' ? '#f4f1de' : '#cedbdc', 0.79);
        block(asset, '#636f68', 0, 0.79, 0.418, 0.032, 1.45, 0.036);
        break;
      case 'transformer':
        add('concrete', box, concrete, asset, '#e7e4dd', 0, -0.07, 0, 2.14, 0.28, 1.96);
        add('transformer', g.transformer, m.transformer, asset, '#ffffff', 0, 0.35, 0, 1, 1, 1);
        for (const x of [-0.54, 0, 0.54]) {
          for (const z of [-0.13, 0.34]) {
            const size = z < 0 ? 0.72 : 1.14;
            add('bushings', g.insulator, m.porcelain, asset, '#774536', x, 1.27, z, size, size, size);
            cylinder(asset, '#bfbb9e', x, 1.29 + 0.56 * size, z, 0.04, 0.065);
          }
        }
        break;
      case 'gridTie':
        for (const x of [-0.88, 0.88]) block(asset, '#697c83', x, 1.12, 0, 0.12, 3, 0.12);
        block(asset, '#758589', 0, 2.55, 0, 2.14, 0.15, 0.145);
        for (const x of [-0.62, 0, 0.62]) cylinder(asset, '#836455', x, 2.77, 0, 0.09, 0.33);
        break;
      case 'scada':
        add('concrete', box, concrete, asset, '#deded6', 0, -0.09, 0, 2.84, 0.25, 2.1);
        housing(asset, 2.55, 1.9, 1.86, '#eff1ea', 0.99);
        block(asset, '#486b79', -0.48, 1.17, 0.95, 0.86, 0.46, 0.027);
        block(asset, '#657b7a', 0.62, 0.81, 0.95, 0.61, 1.44, 0.027);
        break;
      case 'lightningProtection':
        cylinder(asset, '#bcc8c5', 0, -0.13, 0, 0.065, 4.35);
        cylinder(asset, '#9e684a', 0.10, -0.3, 0, 0.012, 4.2);
        cylinder(asset, '#986348', 0.24, -2.0, 0, 0.028, 0.74);
        block(asset, '#97694d', 0.17, -2.08, 0, 0.16, 0.027, 0.027);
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
        add('floats', g.pontoon, hdpe, asset, '#a9c0be', 0, -2.7, 0, 1.7, 0.46, 1.65);
        cylinder(asset, '#a2b6be', 0, -1.16, 0, 0.06, 2.8);
        block(asset, '#bacad0', 0.23, -0.37, 0, 0.5, 0.07, 0.15);
        block(asset, '#bcc8d0', 0, 0.04, 0, 0.78, 0.022, 0.028);
        block(asset, '#eec06c', -0.32, 0.09, 0, 0.17, 0.13, 0.022, 0, 0, 0.22);
        cylinder(asset, '#e6ebec', 0.4, -0.32, 0, 0.12, 0.026);
        add('sensorDome', g.sensorDome, m.porcelain, asset, '#9dc8d9', 0.4, -0.31, 0, 0.094, 0.094, 0.094);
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
        for (let i = 0; i < 15; i++) bridgeBay(asset, (i - 7) * 1.55, 0, 0);
        for (const x of [-11.6, 0, 11.6]) for (let i = 0; i < 4; i++)
          bridgeBay(asset, x, (x === 0 ? -1 : 1) * (i + 0.5) * 1.5, Math.PI / 2);
        for (const x of [-0.45, 0.45]) {
          cylinder(asset, '#98a2a4', x, 0.43, -5.86, 0.15, 1.10);
          cylinder(asset, '#e5aa54', x, 0.88, -5.86, 0.155, 0.08);
        }
        break;
    }
  }

  function bridgeBay(asset: ComponentDefinition, x: number, z: number, angle: number): void {
    add('floats', g.pontoon, hdpe, asset, '#aebcc4', x, -0.12, z, 1.44, 0.42, 0.91, 0, angle);
    add('trays', g.tray, m.hardware, asset, '#ffffff', x, 0, z, 0.96, 1, 1, 0, angle);
    block(asset, '#9ca9ab', x, 0.265, z, 0.055, 0.038, 0.54, 0, angle);
  }

  const moorings = SITE_COMPONENTS.filter(asset => asset.kind === 'mooringLine');
  const fairleads = new Map<string, Vector3>();
  for (const line of moorings) {
    const unit = SITE_COMPONENTS.find(asset => asset.id === line.unitId)!;
    const [origin, anchor] = line.path!;
    const dx = anchor.x - origin.x, dz = anchor.z - origin.z;
    const reach = 1 / Math.max(Math.abs(dx) / (SITE_LAYOUT.unitWidth / 2), Math.abs(dz) / (SITE_LAYOUT.unitLength / 2));
    const local = new Vector3(dx * reach, 0.17, dz * reach);
    fairleads.set(line.id, local);
    block(unit, '#76888f', local.x, 0.12, local.z, 0.32, 0.12, 0.26);
    hoop(unit, '#c1cacc', local.x, local.y, local.z, 0.13);
  }

  // Flange plates and retaining pins at the actual coupler endpoints.
  for (const unit of SITE_COMPONENTS.filter(asset => asset.kind === 'unit')) {
    for (const side of [-1, 1]) for (const alongX of [true, false]) {
      const x = alongX ? side * SITE_LAYOUT.unitWidth / 2 : 0;
      const z = alongX ? 0 : side * SITE_LAYOUT.unitLength / 2;
      if (alongX ? unit.position.x * side > 12 : unit.position.z * side > 10) continue;
      block(unit, '#78868c', x, 0.105, z, 0.39, 0.12, 0.34);
      cylinder(unit, '#cfcebe', x, 0.185, z, 0.069, 0.08);
    }
  }
  const floor = buildReservoir();
  function buildReservoir(): Mesh {
    const random = new Mulberry32(508);
    const bed = new PlaneGeometry(260, 252, 38, 36);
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
    const floor = new Mesh(reservoirGround(bed), new MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    scene.add(floor);

    // Sloped riprap and a straight concrete crest follow the shore anchor survey line.
    add('embankment', g.embankment, concrete, undefined, '#c3c2aa', 0, -0.39, -37.14, 230, 0.36, 6.4, 0.42);
    add('embankment', g.embankment, concrete, undefined, '#c6c3ab', 0, 0.57, -40.75, 230, 0.89, 1.82);
    for (let x = -110; x <= 110; x += 2.7) {
      block(undefined, '#9d9e8c', x, 0.99, -39.84, 2.65, 0.14, 0.32, 0.24);
      block(undefined, '#c3bb94', x, 1.062, -51, 1.34, 0.012, 0.067);
    }
    for (let i = 0; i < 286; i++) {
      const x = (i / 285 - 0.5) * 230 + random.next() * 0.66;
      const z = -38.42 + random.next() * 1.40;
      const size = 0.54 + random.next() * 0.83;
      const y = -0.13 + (-z - 37.14) * 0.445;
      add('riprap', g.rock, m.riprap, undefined, i % 2 ? '#c3c5c1' : '#e6daca', x, y, z, size * (0.91 + random.next() * 0.35), size * 0.66, size, random.next(), random.next() * 6, 0.52);
    }
    for (let i = 0; i < 108; i++) {
      const x = (random.next() - 0.5) * 224;
      const z = -57 - random.next() * 55;
      const h = 1.6 + random.next() * 4.4;
      add('trunks', g.trunk, m.bark, undefined, '#695746', x, 1 + h * 0.30, z, h * 0.055, h * 0.60, h * 0.055, 0.05);
      add('foliage', g.crown, m.foliage, undefined, ['#688753', '#889b5e', '#587b58'][i % 3],
        x, 1 + h * 0.72, z, h * 0.56, h * 0.77, h * (0.45 + random.next() * 0.2), 0.12, random.next() * 6);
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
    if (batch.parts.some(part => part.asset)) moving.push({ mesh, parts: batch.parts, key });
  }
  pickables.push(floor);

  const trunks = SITE_COMPONENTS.filter(asset => asset.kind === 'acTrunk');
  const mooringParts = 10;
  const lines = new InstancedMesh(g.sleeve, metal, moorings.length * mooringParts + 24 * 2);
  lines.name = 'Dynamic structural connections';
  lines.frustumCulled = false;
  lines.instanceMatrix.setUsage(DynamicDrawUsage);
  scene.add(lines);
  pickables.push(lines);
  const lineIds: (string | undefined)[] = [];
  for (const asset of moorings) for (let i = 0; i < mooringParts; i++) lineIds.push(asset.id);
  for (let i = 0; i < 24 * 2; i++) lineIds.push(undefined);
  pickIds.set(lines, lineIds);

  const trunkMeshes = trunks.map(asset => {
    const { x, y, z } = asset.position;
    const origin = new Vector3(x, y, z);
    const variants = [false, true].map(broken => {
      const mesh = new InstancedMesh(armoredTrunk(asset.path!, origin, broken), m.armor, 1);
      mesh.setMatrixAt(0, new Matrix4().makeTranslation(x, y, z));
      mesh.setColorAt(0, new Color(broken ? '#a65035' : '#292f36'));
      mesh.computeBoundingSphere();
      mesh.count = broken ? 0 : 1;
      scene.add(mesh);
      pickables.push(mesh);
      pickIds.set(mesh, [asset.id]);
      return mesh;
    });
    return { asset, variants };
  });

  const weather = SITE_COMPONENTS.find(asset => asset.kind === 'weatherStation')!;
  const rotor = new Object3D();
  rotor.position.set(weather.position.x, weather.position.y + 0.3, weather.position.z);
  const rotorParts = new InstancedMesh(g.rotor, metal, 1);
  rotorParts.setMatrixAt(0, new Matrix4());
  rotorParts.setColorAt(0, new Color('#bfccd2'));
  rotor.add(rotorParts);
  scene.add(rotor);
  pickables.push(rotorParts);
  pickIds.set(rotorParts, [weather.id]);

  // Water does not write depth. Composite the footprints after it, before incident particles.
  const casters = SITE_COMPONENTS.filter(asset => asset.kind === 'unit' || asset.kind === 'inverter');
  const shadows = new InstancedMesh(new PlaneGeometry().rotateX(-Math.PI / 2), m.contactShadow, casters.length);
  shadows.renderOrder = 1.5;
  shadows.frustumCulled = false;
  scene.add(shadows);
  function updateShadows() {
    casters.forEach((asset, i) => {
      const state = tracked.get(asset.id)!;
      const { x, y, z } = state.worldPos;
      const { width, length } = asset.boundsMeters!;
      cursor.position.set(x, 0.025, z);
      cursor.rotation.set(0, state.transform.rotY, 0);
      cursor.scale.set(width * 1.20, 1, length * 1.24);
      cursor.updateMatrix();
      shadows.setMatrixAt(i, cursor.matrix);
      shadows.setColorAt(i, tint.setScalar(Math.max(0, 1 - Math.abs(y - asset.position.y) * 0.8)));
    });
    shadows.instanceMatrix.needsUpdate = true;
    shadows.instanceColor!.needsUpdate = true;
  }

  const overlay = createDiagnosticOverlay(scene);
  // 診斷視圖僅以實例色染色既有設備；模組框沿用所屬組串狀態，電池片外觀保持原樣。
  const diagnosticTinted = new Set(['frames', 'housings', 'stringHarness']);
  function diagnosticColor(state: ComponentSnapshot): Color {
    let status = state.electricalState.diagnosticStatus;
    if (state.kind === 'module' && status === 'normal') {
      status = tracked.get(state.downstreamId!)!.electricalState.diagnosticStatus;
    }
    return DIAGNOSTIC_COLORS[status];
  }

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
  const fairleadPosition = new Vector3();
  function updateConnections(snapshot: SimulationSnapshot, xray: number): void {
    let index = 0;
    for (const definition of moorings) {
      const state = tracked.get(definition.id)!;
      const [origin, end] = state.path!;
      const unit = tracked.get(definition.unitId!)!;
      rotation.set(unit.transform.tiltX, unit.transform.rotY, unit.transform.tiltZ);
      const start = fairleadPosition.copy(fairleads.get(definition.id)!).applyEuler(rotation);
      start.x += origin.x;
      start.y += origin.y;
      start.z += origin.z;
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
      const sag = snapped ? 2.4 : 0.53 * (1 - Math.min(1, load));
      interpolatePath(start, end, 0.025, sag, a);
      interpolatePath(start, end, 0.13, sag, b);
      a.y += 0.025 * 0.66;
      b.y += 0.13 * 0.66;
      section(index++, a, b, 0.115 + xray * 0.045, tint);
      interpolatePath(start, end, 0.94, sag, a);
      interpolatePath(start, end, 1, 0, b);
      a.y += 0.62;
      b.y += 0.66;
      section(index++, a, b, 0.14, tint);
    }
    for (const { asset, variants } of trunkMeshes) {
      const snapped = tracked.get(asset.id)!.physicalState.snapped;
      variants[0].count = snapped ? 0 : 1;
      variants[1].count = snapped ? 1 : 0;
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

  function update(snapshot: SimulationSnapshot, xray: number, diagnostics = false): void {
    for (const component of snapshot.components) tracked.set(component.id, component);
    for (const { mesh, parts, key } of moving) {
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (!part.asset) continue;
        const state = tracked.get(part.asset.id)!;
        const { worldPos, transform, physicalState: damage, electricalState } = state;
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
        if (key === 'beacons') {
          const { status } = electricalState;
          tint.copy(status === 'tripped' || status === 'offline' ? offline : status === 'degraded' ? high : online);
          if (status === 'notApplicable') tint.set('#48585f');
        }
        if (diagnostics && diagnosticTinted.has(key)
          && (state.kind === 'module' || state.kind === 'string' || state.kind === 'combiner' || state.kind === 'inverter')) {
          tint.copy(diagnosticColor(state));
        }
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
    updateShadows();
    overlay.update(tracked, diagnostics);
    updateConnections(snapshot, xray);
  }

  return {
    pickables,
    pickIds,
    update,
    updateConnections,
    animateDiagnostics: overlay.animate,
    setShadowOpacity: (xray: number) => { m.contactShadow.uniforms.opacity.value = 0.36 * (1 - xray); },
    animateWeather: (rotationY: number) => { rotor.rotation.y = rotationY; },
  };
}
