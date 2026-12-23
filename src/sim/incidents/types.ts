import type { ElectricalGraph } from '../electricalGraph';
import type { ComponentRegistry } from '../registry';
import type { SpatialIndex } from '../spatialIndex';
import type { StructuralGraph } from '../structuralGraph';
import type {
  BilingualText, ComponentState, EffectKind, EnvironmentState, Mulberry32, TripReason, Vec3,
} from '../types';

export interface IncidentInput {
  type: string;
  worldPos: Vec3;
  componentId?: string;
  windSpeed?: number;
  windDirDeg?: number;
  seed?: number;
}

export interface ResolvedIncident extends IncidentInput {
  seed: number;
  windSpeed: number;
  windDirDeg: number;
}

export interface IncidentContext {
  readonly registry: ComponentRegistry;
  readonly spatial: SpatialIndex;
  readonly structural: StructuralGraph;
  readonly electrical: ElectricalGraph;
  readonly rng: Mulberry32;
  readonly time: number;
  readonly dt: number;
  emit(code: string, text: BilingualText, componentIds?: readonly string[]): void;
  effect(kind: EffectKind, worldPos: Vec3, duration: number, strength: number, componentId?: string): void;
  trip(id: string, reason: TripReason, text: BilingualText, causes?: readonly string[]): boolean;
  setEnvironment(environment: EnvironmentState): void;
  recordInsulation(componentId: string, risoMohm: number, sample: boolean): void;
}

export interface ActiveIncident {
  step(context: IncidentContext, elapsed: number): 'complete' | void;
}

export interface IncidentHandler {
  readonly type: string;
  start(context: IncidentContext, input: Readonly<ResolvedIncident>): ActiveIncident | void;
}

export function targetUnit(context: IncidentContext, input: ResolvedIncident): ComponentState {
  const target = input.componentId ? context.registry.get(input.componentId) : undefined;
  if (target?.kind === 'unit') return target;
  if (target?.mountedOn) {
    const support = context.registry.require(target.mountedOn);
    if (support.kind === 'unit') return support;
  }
  if (target?.unitId) return context.registry.require(target.unitId);
  const point = target ? context.registry.getWorldPosition(target) : input.worldPos;
  const unit = context.spatial.findNearest(point, component => component.kind === 'unit');
  if (!unit) throw new Error('案場缺少浮台 / No floating platform in the site');
  return unit;
}

/** 風向角以正北為零度，順時針增加，表示風前進的方向。 */
export function windVector(degrees: number): { x: number; z: number } {
  const radians = degrees * Math.PI / 180;
  return { x: Math.sin(radians), z: -Math.cos(radians) };
}
