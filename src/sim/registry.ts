import { SITE_COMPONENTS } from './config';
import {
  DAMAGE_ORDER, type ComponentDefinition, type ComponentKind, type ComponentSnapshot,
  type ComponentState, type DamageSeverity, type PhysicalState, type TransformDelta, type Vec3,
} from './types';

function emptyTransform(): TransformDelta {
  return { sinkY: 0, tiltX: 0, tiltZ: 0, offsetX: 0, offsetZ: 0, upliftY: 0, rotY: 0 };
}

function combineTransform(base: TransformDelta, delta: Partial<TransformDelta>): TransformDelta {
  return {
    sinkY: base.sinkY + (delta.sinkY ?? 0),
    tiltX: base.tiltX + (delta.tiltX ?? 0),
    tiltZ: base.tiltZ + (delta.tiltZ ?? 0),
    offsetX: base.offsetX + (delta.offsetX ?? 0),
    offsetZ: base.offsetZ + (delta.offsetZ ?? 0),
    upliftY: base.upliftY + (delta.upliftY ?? 0),
    rotY: base.rotY + (delta.rotY ?? 0),
  };
}

export class ComponentRegistry implements Iterable<ComponentState> {
  private readonly components = new Map<string, ComponentState>();
  private readonly byKind = new Map<ComponentKind, ComponentState[]>();
  private readonly motion = new Map<string, TransformDelta>();

  constructor(private readonly definitions: readonly ComponentDefinition[] = SITE_COMPONENTS) {
    this.reset();
  }

  [Symbol.iterator](): IterableIterator<ComponentState> {
    return this.components.values();
  }

  get size(): number {
    return this.components.size;
  }

  get(id: string): ComponentState | undefined {
    return this.components.get(id);
  }

  require(id: string): ComponentState {
    const component = this.get(id);
    if (!component) throw new Error(`找不到元件 / Unknown component: ${id}`);
    return component;
  }

  ofKind(kind: ComponentKind): readonly ComponentState[] {
    return this.byKind.get(kind) ?? [];
  }

  damage(id: string, severity: DamageSeverity, changes: Partial<Omit<PhysicalState, 'severity'>> = {}): void {
    const state = this.require(id).physicalState;
    if (DAMAGE_ORDER[severity] > DAMAGE_ORDER[state.severity]) state.severity = severity;
    Object.assign(state, changes);
  }

  /** 標記曝露或待檢，不提升受損等級。 */
  flag(id: string, changes: Partial<Pick<PhysicalState, 'exposed' | 'inspectionRequired' | 'submerged'>>): void {
    Object.assign(this.require(id).physicalState, changes);
  }

  addMotion(id: string, delta: Partial<TransformDelta>): void {
    this.motion.set(id, combineTransform(this.motion.get(id) ?? emptyTransform(), delta));
  }

  clearMotion(): void {
    this.motion.clear();
  }

  getTransform(component: ComponentState): TransformDelta {
    const own = combineTransform(component.transform, this.motion.get(component.id) ?? {});
    const parent = component.mountedOn && this.require(component.mountedOn);
    if (!parent) return own;
    const transform = this.getTransform(parent);
    return { ...own, tiltX: own.tiltX + transform.tiltX, tiltZ: own.tiltZ + transform.tiltZ, rotY: own.rotY + transform.rotY };
  }

  getWorldPosition(component: ComponentState): Vec3 {
    const { position, mountedOn } = component;
    const own = combineTransform(component.transform, this.motion.get(component.id) ?? {});
    const parent = mountedOn && this.require(mountedOn);
    if (!parent) {
      return {
        x: position.x + own.offsetX,
        y: position.y - own.sinkY + own.upliftY,
        z: position.z + own.offsetZ,
      };
    }

    const origin = this.getWorldPosition(parent);
    const { tiltX, tiltZ, rotY } = this.getTransform(parent);
    const x = position.x - parent.position.x + own.offsetX;
    const y = position.y - parent.position.y - own.sinkY + own.upliftY;
    const z = position.z - parent.position.z + own.offsetZ;
    const yAfterX = y * Math.cos(tiltX) - z * Math.sin(tiltX);
    const zAfterX = y * Math.sin(tiltX) + z * Math.cos(tiltX);
    const xAfterZ = x * Math.cos(tiltZ) - yAfterX * Math.sin(tiltZ);
    return {
      x: origin.x + xAfterZ * Math.cos(rotY) + zAfterX * Math.sin(rotY),
      y: origin.y + x * Math.sin(tiltZ) + yAfterX * Math.cos(tiltZ),
      z: origin.z + zAfterX * Math.cos(rotY) - xAfterZ * Math.sin(rotY),
    };
  }

  getWorldPath(component: ComponentState): readonly Vec3[] | undefined {
    if (component.unitId && component.anchorId) {
      return [
        this.getWorldPosition(this.require(component.unitId)),
        this.getWorldPosition(this.require(component.anchorId)),
      ];
    }
    return component.path;
  }

  snapshot(): ComponentSnapshot[] {
    return Array.from(this, component => structuredClone({
      ...component,
      transform: this.getTransform(component),
      worldPos: this.getWorldPosition(component),
      path: this.getWorldPath(component),
    }));
  }

  reset(): void {
    this.components.clear();
    this.byKind.clear();
    this.clearMotion();
    for (const definition of this.definitions) {
      if (this.components.has(definition.id)) throw new Error(`元件編號重複 / Duplicate component: ${definition.id}`);
      const component: ComponentState = {
        ...structuredClone(definition),
        physicalState: {
          severity: 'intact', burning: false, melted: false, punctured: false, rackingSqueezed: false,
          microCracked: false, shattered: false, hotSpot: false, snapped: false, tension: 0,
          exposed: false, inspectionRequired: false, submerged: false,
        },
        electricalState: { status: 'notApplicable', tripReason: null, availableDcKwp: 0, availableAcKw: 0, diagnosticStatus: 'normal' },
        transform: emptyTransform(),
      };
      this.components.set(component.id, component);
      const siblings = this.byKind.get(component.kind);
      if (siblings) siblings.push(component);
      else this.byKind.set(component.kind, [component]);
    }
  }
}
