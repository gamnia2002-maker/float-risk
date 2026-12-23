import {
  BoxGeometry, BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry,
  Float32BufferAttribute, SphereGeometry, IcosahedronGeometry, LatheGeometry, PlaneGeometry, TubeGeometry,
  Vector2, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

function box(w: number, h: number, d: number, x = 0, y = 0, z = 0) {
  return new BoxGeometry(w, h, d).translate(x, y, z);
}

function pin(r: number, h: number, x: number, y: number, z: number) {
  return new CylinderGeometry(r, r, h, 6).translate(x, y, z);
}

// Bake the finishes and local poses into a single ungrouped geometry per assembly.
function painted(g: BufferGeometry, hex: string): BufferGeometry {
  const c = new Color(hex);
  const rgb = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < rgb.length; i += 3) c.toArray(rgb, i);
  return g.setAttribute('color', new Float32BufferAttribute(rgb, 3));
}

function assembly(parts: BufferGeometry[]) {
  const faces = parts.map(g => g.index ? g.toNonIndexed() : g);
  const result = mergeGeometries(faces, false)!;
  for (const face of new Set([...parts, ...faces])) face.dispose();
  return result;
}

type Rim = [width: number, depth: number, cut: number, height: number];

// Eight-sided horizontal sections give folded lips and rounded shoulders crisp silhouettes.
function shell(rims: Rim[], cap = true) {
  const points: number[] = [], uv: number[] = [], indices: number[] = [];
  const rings = rims.map(([width, depth, c, y]) => {
    const w = width / 2, d = depth / 2;
    return [[-w + c, y, d], [w - c, y, d], [w, y, d - c], [w, y, -d + c],
    [w - c, y, -d], [-w + c, y, -d], [-w, y, -d + c], [-w, y, d - c]];
  });
  for (let layer = 1; layer < rings.length; layer++) {
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8, base = points.length / 3;
      points.push(...rings[layer - 1][i], ...rings[layer - 1][j], ...rings[layer][j], ...rings[layer][i]);
      const v0 = (layer - 1) / (rings.length - 1), v1 = layer / (rings.length - 1);
      uv.push(0, v0, 1, v0, 1, v1, 0, v1);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  for (const layer of cap ? [0, rings.length - 1] : [0]) {
    const base = points.length / 3;
    for (const p of rings[layer]) {
      points.push(...p);
      uv.push(0.5 + p[0] / rims[layer][0], 0.5 - p[2] / rims[layer][1]);
    }
    for (let i = 1; i < 7; i++) indices.push(base, base + i + (layer ? 0 : 1), base + i + (layer ? 1 : 0));
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function curve(points: number[][], radius: number, segments: number, sides = 6) {
  const path = new CatmullRomCurve3(points.map(([x, y, z]) => new Vector3(x, y, z)));
  return new TubeGeometry(path, segments, radius, sides, false);
}

function reinforcedPontoon() {
  const body = shell([[0.87, 0.92, 0.09, -0.5], [1, 1, 0.10, -0.20], [1, 1, 0.10, 0.26], [0.91, 0.96, 0.09, 0.5]]);
  const parts = [body];
  for (const z of [-0.34, -0.17, 0, 0.17, 0.34]) for (const side of [-1, 1]) {
    // A pressed stiffener folds out of the wall and returns under the shoulder.
    const rib = new PlaneGeometry(0.028, 0.70, 2, 1);
    const pos = rib.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const ridge = i % 3 === 1 ? 0.021 : -0.01;
      pos.setZ(i, ridge);
    }
    rib.computeVertexNormals();
    parts.push(rib.rotateY(side * Math.PI / 2).translate(side * 0.5, 0.02, z));
  }
  return assembly(parts);
}

function boltHead(x: number, y: number, z: number) {
  // Six pitched facets converge at the crown of the hex head.
  const crown = new CylinderGeometry(0, 0.021, 0.009, 6, 1, true);
  return crown.translate(x, y + 0.0045, z);
}

function solarModule(w: number, d: number) {
  const frame = shell([[w + 0.024, d + 0.024, 0.024, -0.036], [w + 0.037, d + 0.037, 0.022, 0.041], [w - 0.009, d - 0.009, 0.012, 0.039]], false);
  const fasteners = [painted(box(0.24, 0.054, 0.17, 0, -0.058, -d * 0.25), '#363e45')];
  for (const side of [-1, 1]) {
    fasteners.push(painted(box(0.08, 0.035, 0.105, side * (w / 2 + 0.024), 0.032, side * 0.55), '#bfc8cb'),
      painted(boltHead(side * (w / 2 + 0.034), 0.051, side * 0.55), '#66747d'));
  }
  return {
    frame, fittings: assembly(fasteners),
    cells: new PlaneGeometry(w - 0.007, d - 0.007).rotateX(-Math.PI / 2).translate(0, 0.038, 0),
  };
}

function cabinetBody() {
  const body = new BoxGeometry();
  const uv = body.attributes.uv;
  // +/-Z are door panels. Other faces sample uninterrupted powder coating.
  for (let i = 0; i < 16; i++) uv.setXY(i, 0.01 + uv.getX(i) * 0.025, 0.12 + uv.getY(i) * 0.7);
  return body;
}

function housingHardware() {
  const parts = [painted(box(1.045, 0.045, 1.055, 0, 0.515, 0), '#c9d4d5'),
  painted(box(1.015, 0.085, 1.025, 0, -0.465, 0), '#47535d'),
  painted(box(0.038, 0.14, 0.067, 0.336, 0.04, 0.524), '#3c494f'),
  painted(box(0.18, 0.085, 0.06, -0.30, 0.33, 0.507), '#33444b')];
  for (let i = 0; i < 9; i++) {
    parts.push(painted(box(0.025, 0.63, 0.105, (i - 4) * 0.095, -0.02, -0.546), '#7e8b8f'),
      painted(box(0.054, 0.031, 0.52, 0.522, (i - 4) * 0.059, 0), '#758287'));
  }
  for (const x of [-0.32, -0.16, 0.16, 0.32])
    parts.push(painted(pin(0.047, 0.10, x, -0.545, 0.21), '#323e43'));
  return assembly(parts);
}

function cableLoom() {
  const parts: BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const x = side * 0.16;
    parts.push(painted(curve([[x, -0.56, 0.21], [x, -0.68, 0.22], [x + 0.07, -0.71, 0.36],
    [x + 0.26, -0.70, 0.44], [x + 0.32, -0.67, 0.32], [x + 0.38, -0.67, -0.41]], 0.016, 20),
      side < 0 ? '#ad382d' : '#20262c'));
  }
  return assembly(parts);
}

function bridgeSection() {
  const parts = [painted(box(1.56, 0.065, 0.61, 0, 0.13, 0), '#7a8e95')];
  for (const z of [-0.32, 0.32]) {
    for (const y of [0.16, 0.29, 0.52]) parts.push(painted(box(1.6, 0.035, 0.034, 0, y, z), '#d0d8d9'));
    for (let i = 0; i < 6; i++) parts.push(painted(box(0.046, 0.14, 0.034, (i - 2.5) * 0.255, 0.23, z), '#a3b2b9'));
    for (const side of [-1, 1]) parts.push(painted(box(0.83, 0.032, 0.036).rotateZ(side * 0.29)
      .translate(side * 0.4, 0.405, z), '#a3b2b9'));
  }
  return assembly(parts);
}

function stringHarness() {
  // Two insulated conductors run along each string rail, with a relaxed return into the deck.
  const wires = [-1, 1].map(side => {
    const z = side * 0.032;
    return painted(curve([[-3.84, 0, z], [-3.48, 0.02, z], [-1.45, 0.02, z], [-1.22, 0.008, z + 0.09],
    [-0.97, 0.008, z + 0.09], [-0.72, 0.02, z], [3.42, 0.02, z], [3.66, -0.04, z + 0.05], [3.69, -0.15, z + 0.09]],
      0.021, 15, 4), side < 0 ? '#ad3c32' : '#232a32');
  });
  return assembly(wires);
}

export function reservoirGround(bed: BufferGeometry) {
  return assembly([bed,
    painted(box(235, 2, 79, 0, -0.03, -81), '#788a65'),
    painted(box(230, 0.11, 6.8, 0, 0.99, -51), '#97968b')]);
}

function transformer() {
  const parts = [box(1.65, 1.20, 1.07, 0, 0.32, 0),
  new CylinderGeometry(0.19, 0.19, 1.45, 14).rotateZ(Math.PI / 2).translate(0, 1.19, -0.46)];
  for (const x of [-0.61, 0.61]) parts.push(pin(0.055, 0.34, x, 1.03, -0.46));
  for (const z of [-0.65, 0.65]) for (let i = 0; i < 11; i++) parts.push(box(0.041, 0.92, 0.31, (i - 5) * 0.15, 0.32, z));
  return assembly(parts);
}

function bushing() {
  const profile = [new Vector2(0.09, 0)];
  for (let i = 0; i < 5; i++) {
    const y = i * 0.1;
    profile.push(new Vector2(0.08, y + 0.017), new Vector2(0.16 - i * 0.009, y + 0.038), new Vector2(0.073, y + 0.082));
  }
  profile.push(new Vector2(0.046, 0.56), new Vector2(0, 0.56));
  return new LatheGeometry(profile, 10);
}

function treeCrown() {
  const lobes = [[-0.33, -0.04, 0.08, 0.63], [0.32, 0.02, -0.16, 0.67], [0.17, -0.04, 0.37, 0.55],
  [-0.15, 0.18, -0.27, 0.64], [-0.03, 0.31, 0.06, 0.59]];
  const greens = ['#a3ae83', '#b2c69b', '#869a77', '#bfcb9e', '#c6d69f'];
  return assembly(lobes.map(([x, y, z, r], i) => {
    const lobe = new IcosahedronGeometry(r, 0);
    const p = lobe.attributes.position, n = lobe.attributes.normal;
    const radial = new Vector3(), normal = new Vector3();
    for (let v = 0; v < p.count; v++) {
      radial.fromBufferAttribute(p, v).normalize();
      normal.fromBufferAttribute(n, v).lerp(radial, 0.64).normalize();
      n.setXYZ(v, normal.x, normal.y, normal.z);
    }
    return painted(lobe.rotateY(i * 1.37).scale(1, 0.82 + i * 0.031, 0.94).translate(x, y, z), greens[i]);
  }));
}

// A continuous jacket follows the surveyed trunk with service slack at the floating elbow.
// Both ends of a severed span drop between the bridge pontoons.
export function armoredTrunk(path: readonly { x: number; y: number; z: number }[], origin: Vector3, broken: boolean) {
  const [start, bend, shoreBend, riser, station] = path.map(p => new Vector3(p.x, p.y, p.z).sub(origin));
  const side = Math.sign(shoreBend.x - bend.x);
  const point = (base: Vector3, x: number, y: number, z: number) => base.clone().add(new Vector3(x, y, z));
  const y = 0.14;
  const mid = bend.clone().lerp(shoreBend, 0.5);
  const first = [point(start, 0, 0.10, 0), point(start, 0, 0.05, -0.8), point(bend, 0, y, 0.85),
  point(bend, 0.22 * side, y, 0.18), point(bend, 0.72 * side, y, 0), point(bend, 1.0 * side, y, 0),
  point(bend, 1.25 * side, y, 0.15), point(bend, 1.53 * side, y, 0.18), point(bend, 1.85 * side, y, 0)];
  const last = [point(shoreBend, -0.85 * side, y, 0), point(shoreBend, -0.17 * side, y, -0.16),
  point(shoreBend, 0, y, -0.85), point(riser, 0, y, 0.85), point(riser, 0, 0.33, 0.15),
  point(riser, 0, 0.82, -0.15), point(riser, 0, 0.98, -0.42), point(station, 0, 0.10, 0)];
  const runs = broken
    ? [[...first, point(mid, -1.2 * side, 0.09, 0), point(mid, -0.6 * side, -0.85, 0.50)],
    [point(mid, 0.7 * side, -0.72, -0.46), point(mid, 1.25 * side, 0.09, 0), ...last]]
    : [[...first, ...last]];
  return assembly(runs.map(points => new TubeGeometry(new CatmullRomCurve3(points), points.length * 4, 0.078, 8, false)));
}

function weatherRotor() {
  const parts: BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const angle = i * Math.PI * 2 / 3;
    parts.push(pin(0.014, 0.37, 0, 0, 0).rotateX(Math.PI / 2).translate(0, 0, 0.19).rotateY(angle),
      new SphereGeometry(0.112, 8, 4, 0, Math.PI).rotateY(Math.PI / 2)
        .translate(0, 0.016, 0.38).rotateY(angle));
  }
  return assembly(parts);
}

function embankment() {
  const wall = new BoxGeometry();
  const uv = wall.attributes.uv;
  for (let i = 8; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 54, uv.getY(i));
  return wall;
}

export function createGeometryLibrary(panelWidth: number, panelLength: number) {
  return {
    box: new BoxGeometry(), pipe: new CylinderGeometry(1, 1, 1, 6),
    sleeve: new CylinderGeometry(1, 1, 1, 6, 1, true),
    module: solarModule(panelWidth, panelLength),
    pontoon: shell([[0.88, 0.92, 0.09, -0.5], [1, 1, 0.10, -0.25], [1, 1, 0.10, 0.27], [0.91, 0.96, 0.09, 0.5]]),
    stringHarness: stringHarness(), reinforcedPontoon: reinforcedPontoon(), cabinet: cabinetBody(), cabinetHardware: housingHardware(), loom: cableLoom(), tray: bridgeSection(),
    rotor: weatherRotor(), sensorDome: new SphereGeometry(1, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2),
    embankment: embankment(), transformer: transformer(), insulator: bushing(),
    crown: treeCrown(), trunk: assembly([new CylinderGeometry(0.48, 1, 1, 6),
    new CylinderGeometry(0.022, 0.05, 0.49, 4, 1, true).rotateZ(0.63).translate(-0.13, 0.29, 0).scale(10, 1, 10),
    new CylinderGeometry(0.018, 0.046, 0.50, 4, 1, true).rotateX(0.72).translate(0, 0.33, 0.16).scale(10, 1, 10)]),
    rock: new IcosahedronGeometry(0.77, 0).scale(1.12, 0.79, 0.87).rotateZ(0.27),

  };
}
