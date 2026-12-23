export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export function distanceSquared(a: Vec3, b: Vec3): number {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
}

export interface BilingualText {
  zh: string;
  en: string;
}

export type ComponentKind =
  | 'unit' | 'module' | 'string' | 'serviceFloat' | 'combiner' | 'inverter'
  | 'acTrunk' | 'cableBridge' | 'station' | 'lvSwitchgear' | 'transformer'
  | 'mvSwitchgear' | 'gridTie' | 'scada' | 'lightningProtection'
  | 'seabedAnchor' | 'shoreAnchor' | 'mooringLine' | 'weatherStation'
  | 'buoy' | 'gangway';

export interface ComponentDefinition {
  readonly id: string;
  readonly kind: ComponentKind;
  readonly position: Vec3;
  readonly radius: number;
  readonly mountedOn?: string;
  readonly downstreamId?: string;
  readonly dcKwp?: number;
  readonly acKw?: number;
  readonly tiltDeg?: number;
  readonly boundsMeters?: { readonly width: number; readonly length: number };
  readonly unitId?: string;
  readonly anchorId?: string;
  readonly path?: readonly Vec3[];
}

export type DamageSeverity = 'intact' | 'minor' | 'major' | 'destroyed';

export const DAMAGE_ORDER: Readonly<Record<DamageSeverity, number>> = {
  intact: 0, minor: 1, major: 2, destroyed: 3,
};

export interface PhysicalState {
  severity: DamageSeverity;
  burning: boolean;
  melted: boolean;
  punctured: boolean;
  rackingSqueezed: boolean;
  microCracked: boolean;
  shattered: boolean;
  hotSpot: boolean;
  snapped: boolean;
  tension: number;
  /** 曾處於熱、水花、浸水或風掀影響範圍。不代表受損。 */
  exposed: boolean;
  /** 待現場 EL、IR 或絕緣電阻檢測。不代表確認受損。 */
  inspectionRequired: boolean;
  submerged: boolean;
}

export type TripReason = 'dcArc' | 'groundFault' | 'overload' | 'protection' | 'insulationFault';

export type DiagnosticStatus = 'normal' | 'insulationWarning' | 'faulted' | 'isolated';

export type IncidentType = 'fire' | 'impact' | 'typhoon' | 'partialSinking' | 'waterIngress';

export interface ElectricalState {
  status: 'notApplicable' | 'online' | 'degraded' | 'tripped' | 'offline';
  tripReason: TripReason | null;
  availableDcKwp: number;
  availableAcKw: number;
  diagnosticStatus: DiagnosticStatus;
  risoMohm?: number;
}

export interface TransformDelta {
  sinkY: number;
  tiltX: number;
  tiltZ: number;
  offsetX: number;
  offsetZ: number;
  upliftY: number;
  rotY: number;
}

export interface ComponentState extends ComponentDefinition {
  physicalState: PhysicalState;
  electricalState: ElectricalState;
  transform: TransformDelta;
}

export interface ComponentSnapshot extends ComponentState {
  worldPos: Vec3;
}

export interface CausalEvent extends BilingualText {
  id: number;
  tick: number;
  time: number;
  incidentId: number;
  incidentType: string;
  code: string;
  componentIds: string[];
}

export type EffectKind = 'flame' | 'smoke' | 'arc' | 'ripple' | 'splash';

export interface EffectEmitter {
  id: number;
  kind: EffectKind;
  componentId?: string;
  worldPos: Vec3;
  startedAt: number;
  duration: number;
  strength: number;
}

export interface EnvironmentState {
  windSpeed: number;
  windDirDeg: number;
  typhoonIntensity: number;
}

export interface PropertyDamageItem {
  componentId: string;
  kind: ComponentKind;
  severity: Exclude<DamageSeverity, 'intact'>;
  amountTwd: number;
}

export interface InsulationSample {
  time: number;
  risoMohm: number;
}

export interface InsulationTelemetry {
  currentRisoMohm: number;
  thresholdMohm: number;
  thresholdLabel: BilingualText;
  trend: InsulationSample[];
  alertActive: boolean;
  affectedComponentId: string | null;
}

/** 一個損失維度涵蓋的資產。equipmentIds 為模組與浮台以外的元件。 */
export interface AssetGroup {
  moduleCount: number;
  unitCount: number;
  moduleIds: string[];
  unitIds: string[];
  equipmentIds: string[];
}

export interface OutageGroup {
  dcKwp: number;
  acKw: number;
  moduleCount: number;
  moduleIds: string[];
}

export interface LossSummary {
  physicallyDamagedPanels: number;
  physicallyDamagedUnits: number;
  unavailableDcKwp: number;
  unavailableAcKw: number;
  pdBreakdown: PropertyDamageItem[];
  propertyDamageTwd: number;
  estimatedRepairDays: number;
  biEstimate: number;
  /** 四個獨立維度。confirmed 與 suspected 互斥，其餘可重疊。 */
  confirmedPhysicalDamage: AssetGroup;
  suspectedDamage: AssetGroup;
  incidentExposed: AssetGroup;
  electricallyUnavailable: OutageGroup;
}

/** 可重設種子的 Mulberry32 偽亂數產生器。 */
export class Mulberry32 {
  private seed: number;
  private state: number;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.state = this.seed;
  }

  reset(seed = this.seed): void {
    this.seed = seed >>> 0;
    this.state = this.seed;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let value = this.state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }
}
