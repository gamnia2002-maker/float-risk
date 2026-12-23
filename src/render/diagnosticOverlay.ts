import {
  BoxGeometry, Color, DynamicDrawUsage, InstancedMesh, MeshBasicMaterial, Object3D, Vector3, type Scene,
} from 'three';
import { SITE_COMPONENTS } from '../sim/config';
import type { ComponentSnapshot, DiagnosticStatus, Vec3 } from '../sim/types';

export const DIAGNOSTIC_COLORS: Readonly<Record<DiagnosticStatus, Color>> = {
  normal: new Color('#12d6a0'),
  insulationWarning: new Color('#ffb81f'),
  faulted: new Color('#ff2417'),
  isolated: new Color('#9a5cff'),
};

interface Segment { from: Vector3; to: Vector3; width: number; dash: number }

/**
 * 電氣診斷覆蓋層：單一 InstancedMesh（一次 Draw Call），不更動既有 3D 模型與材質。
 * 組串、匯流箱、逆變器與交流主幹依 diagnosticStatus 著色，隔離迴路以虛線呈現。
 */
export function createDiagnosticOverlay(scene: Scene) {
  const circuits = SITE_COMPONENTS.filter(asset =>
    asset.kind === 'string' || asset.kind === 'combiner' || asset.kind === 'inverter' || asset.kind === 'acTrunk');
  const capacity = 640;
  const mesh = new InstancedMesh(
    new BoxGeometry(1, 1, 1),
    new MeshBasicMaterial({ toneMapped: false, fog: false, depthTest: false, depthWrite: false, transparent: true, opacity: 0.94 }),
    capacity,
  );
  mesh.name = 'Electrical diagnostic overlay';
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.setColorAt(0, DIAGNOSTIC_COLORS.normal);
  mesh.instanceColor!.setUsage(DynamicDrawUsage);
  scene.add(mesh);

  const cursor = new Object3D();
  const tint = new Color();
  const statuses: DiagnosticStatus[] = [];
  let pulsing = false;

  const segment = (from: Vec3, to: Vec3, width: number, lift: number, dash: number): Segment => ({
    width, dash,
    from: new Vector3(from.x, from.y + lift, from.z),
    to: new Vector3(to.x, to.y + lift, to.z),
  });

  function segmentsFor(state: ComponentSnapshot, tracked: ReadonlyMap<string, ComponentSnapshot>): Segment[] {
    const { x, y, z } = state.worldPos;
    if (state.kind === 'string') {
      // 沿浮台傾角與下沉量繪製，使局部沉沒時線路跟著傾斜。
      const { tiltZ } = state.transform;
      const dx = Math.cos(tiltZ) * 4.05, dy = Math.sin(tiltZ) * 4.05;
      return [segment({ x: x - dx, y: y - dy, z }, { x: x + dx, y: y + dy, z }, 0.34, 0.66, 1.15)];
    }
    if (state.kind === 'acTrunk') {
      const path = state.path!;
      return path.slice(1).map((point, i) => segment(path[i], point, 0.42, 0.55, 1.2));
    }
    const size = state.kind === 'inverter' ? 2.2 : 1.35;
    const height = state.kind === 'inverter' ? 2.3 : 1.25;
    const marker = segment({ x: x - size / 2, y, z }, { x: x + size / 2, y, z }, size, height, size);
    if (state.kind !== 'combiner') return [marker];
    // 匯流箱到逆變器的直流饋線。
    const downstream = tracked.get(state.downstreamId!)!;
    return [marker, segment(state.worldPos, downstream.worldPos, 0.26, 0.75, 1.3)];
  }

  function paint(time: number): void {
    const wave = 0.72 + 0.28 * Math.sin(time * 6);
    statuses.forEach((status, i) => {
      tint.copy(DIAGNOSTIC_COLORS[status]);
      if (status === 'insulationWarning') tint.multiplyScalar(wave);
      mesh.setColorAt(i, tint);
    });
    mesh.instanceColor!.needsUpdate = true;
  }

  return {
    update(tracked: ReadonlyMap<string, ComponentSnapshot>, enabled: boolean): void {
      mesh.visible = enabled;
      if (!enabled) return;
      statuses.length = 0;
      let count = 0;
      for (const asset of circuits) {
        const state = tracked.get(asset.id)!;
        const status = state.electricalState.diagnosticStatus;
        for (const { from, to, width, dash } of segmentsFor(state, tracked)) {
          const length = from.distanceTo(to);
          const pieces = status === 'isolated' ? Math.max(1, Math.round(length / dash)) : 1;
          for (let i = 0; i < pieces && count < capacity; i++) {
            const fill = pieces > 1 ? 0.62 : 1;
            cursor.position.lerpVectors(from, to, (i + fill / 2) / pieces);
            cursor.lookAt(to);
            cursor.scale.set(width, 0.12, length * fill / pieces);
            cursor.updateMatrix();
            mesh.setMatrixAt(count, cursor.matrix);
            statuses[count++] = status;
          }
        }
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      pulsing = statuses.includes('insulationWarning');
      paint(0);
    },
    animate(time: number): void {
      if (mesh.visible && pulsing) paint(time);
    },
  };
}
