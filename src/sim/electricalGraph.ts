import { CLAIMS_PARAMETERS, SITE_RATINGS } from './config';
import { ComponentRegistry } from './registry';
import {
  DAMAGE_ORDER, type AssetGroup, type ComponentKind, type ComponentState, type DamageSeverity,
  type DiagnosticStatus, type LossSummary, type TripReason,
} from './types';

const ELECTRICAL_ORDER: readonly ComponentKind[] = [
  'module', 'string', 'combiner', 'inverter', 'acTrunk',
  'lvSwitchgear', 'transformer', 'mvSwitchgear', 'gridTie',
];

interface ElectricalEdge {
  from: string;
  to: string;
}

function emptyGroup(): AssetGroup {
  return { moduleCount: 0, unitCount: 0, moduleIds: [], unitIds: [], equipmentIds: [] };
}

function addAsset(group: AssetGroup, component: ComponentState): void {
  if (component.kind === 'module') group.moduleCount = group.moduleIds.push(component.id);
  else if (component.kind === 'unit') group.unitCount = group.unitIds.push(component.id);
  else group.equipmentIds.push(component.id);
}

export class ElectricalGraph {
  private readonly orderedIds: string[];
  private readonly incoming = new Map<string, string[]>();
  private readonly connections: ElectricalEdge[] = [];

  constructor(private readonly registry: ComponentRegistry) {
    this.orderedIds = ELECTRICAL_ORDER.flatMap(kind => registry.ofKind(kind).map(component => component.id));
    for (const id of this.orderedIds) {
      const component = registry.require(id);
      const downstream = component.downstreamId && registry.require(component.downstreamId);
      const stage = ELECTRICAL_ORDER.indexOf(component.kind);
      if (component.kind === 'gridTie') continue;
      if (!downstream || downstream.kind !== ELECTRICAL_ORDER[stage + 1]) {
        throw new Error(`電氣連接無效 / Invalid electrical connection: ${id}`);
      }
      this.connections.push({ from: id, to: downstream.id });
      const inputs = this.incoming.get(downstream.id) ?? [];
      inputs.push(id);
      this.incoming.set(downstream.id, inputs);
    }
    this.recalculate();
  }

  getUpstream(id: string): readonly string[] {
    return this.incoming.get(id) ?? [];
  }

  getDownstream(id: string): string | undefined {
    return this.registry.get(id)?.downstreamId;
  }

  snapshot(): ElectricalEdge[] {
    return this.connections.map(edge => ({ ...edge }));
  }

  trip(id: string, reason: TripReason): boolean {
    const component = this.registry.require(id);
    if (!ELECTRICAL_ORDER.includes(component.kind)) return false;
    // 完好設備因保護動作停用屬於隔離，其餘視為故障點。
    const faulted = reason !== 'protection' || component.physicalState.severity !== 'intact';
    if (component.electricalState.tripReason) {
      // 已跳脫設備其後出現實際故障時，診斷升級為故障點。
      if (faulted) this.setDiagnostic(id, 'faulted');
      return false;
    }
    component.electricalState.tripReason = reason;
    component.electricalState.status = 'tripped';
    this.setDiagnostic(id, faulted ? 'faulted' : 'isolated');
    return true;
  }

  setDiagnostic(id: string, status: DiagnosticStatus): void {
    const state = this.registry.require(id).electricalState;
    // 故障標記不得被隔離或預警覆蓋；預警亦不得覆蓋已隔離的狀態。
    if (state.diagnosticStatus === 'faulted' && (status === 'isolated' || status === 'insulationWarning')) return;
    if (status !== 'insulationWarning' || state.diagnosticStatus === 'normal') state.diagnosticStatus = status;
  }

  recalculate(): void {
    const exporting = new Set<string>();
    for (let index = this.orderedIds.length - 1; index >= 0; index--) {
      const component = this.registry.require(this.orderedIds[index]);
      const { physicalState, electricalState, downstreamId } = component;
      const blocked = electricalState.tripReason || physicalState.severity === 'destroyed'
        || physicalState.shattered || physicalState.snapped;
      if (!blocked && (!downstreamId || exporting.has(downstreamId))) exporting.add(component.id);
    }

    const moduleCounts = new Map<string, number>();
    for (const id of this.orderedIds) {
      const component = this.registry.require(id);
      const { kind, dcKwp, acKw, downstreamId, electricalState } = component;
      const inputs = this.getUpstream(id);
      let onlineModules = 0;
      let ac = 0;
      if (exporting.has(id)) {
        onlineModules = kind === 'module' ? 1 : inputs.reduce((count, upstream) => count + (moduleCounts.get(upstream) ?? 0), 0);
        if (kind === 'inverter') {
          ac = (acKw ?? 0) * (onlineModules / Math.round((dcKwp ?? 0) / SITE_RATINGS.moduleKwp));
        } else if (!dcKwp) {
          ac = inputs.reduce((sum, upstream) => sum + this.registry.require(upstream).electricalState.availableAcKw, 0);
        }
      }
      if (acKw !== undefined) ac = Math.min(ac, acKw);
      electricalState.availableDcKwp = dcKwp ? Number((onlineModules * SITE_RATINGS.moduleKwp).toFixed(6)) : 0;
      electricalState.availableAcKw = ac;
      this.setStatus(component);
      if (downstreamId) moduleCounts.set(id, onlineModules);
    }

    const station = this.registry.get('PV-STATION');
    if (station) {
      const availableModules = this.registry.ofKind('module').filter(module => exporting.has(module.id)).length;
      station.electricalState.availableDcKwp = Number((availableModules * SITE_RATINGS.moduleKwp).toFixed(6));
      station.electricalState.availableAcKw = this.registry.get('GRID-TIE-01')?.electricalState.availableAcKw ?? 0;
      this.setStatus(station);
    }
  }

  private setStatus(component: ComponentState): void {
    const { electricalState, acKw, dcKwp } = component;
    const rated = acKw ?? dcKwp ?? SITE_RATINGS.acKw;
    const available = acKw || !dcKwp ? electricalState.availableAcKw : electricalState.availableDcKwp;
    if (electricalState.tripReason) electricalState.status = 'tripped';
    else if (available <= 0) electricalState.status = 'offline';
    else electricalState.status = available < rated - 1e-9 ? 'degraded' : 'online';
    const { diagnosticStatus } = electricalState;
    if (electricalState.status === 'offline' && (diagnosticStatus === 'normal' || diagnosticStatus === 'insulationWarning')) {
      electricalState.diagnosticStatus = 'isolated';
    }
    // 隔離後又出現實體受損，診斷升級為故障點。
    if (electricalState.diagnosticStatus === 'isolated' && component.physicalState.severity !== 'intact') {
      electricalState.diagnosticStatus = 'faulted';
    }
  }

  getLossSummary(): LossSummary {
    const modules = this.registry.ofKind('module');
    const offlineModuleIds = modules.filter(module => module.electricalState.availableDcKwp === 0).map(module => module.id);
    const unavailableModules = offlineModuleIds.length;
    const unavailableDcKwp = Number((unavailableModules * SITE_RATINGS.moduleKwp).toFixed(6));
    const exportedAcKw = this.registry.get('GRID-TIE-01')?.electricalState.availableAcKw ?? 0;
    const unavailableAcKw = Math.min(SITE_RATINGS.acKw, Math.max(0, SITE_RATINGS.acKw - exportedAcKw));
    const pdBreakdown: LossSummary['pdBreakdown'] = [];
    let maxSeverity: DamageSeverity = 'intact';
    const confirmed = emptyGroup();
    const suspected = emptyGroup();
    const exposed = emptyGroup();
    for (const component of this.registry) {
      const { severity, microCracked, inspectionRequired, submerged, exposed: inZone } = component.physicalState;
      const damaged = severity !== 'intact';
      const suspect = !damaged && (inspectionRequired || microCracked);
      if (damaged) addAsset(confirmed, component);
      if (suspect) addAsset(suspected, component);
      if (damaged || suspect || submerged || inZone) addAsset(exposed, component);
      if (severity === 'intact') continue;
      if (DAMAGE_ORDER[severity] > DAMAGE_ORDER[maxSeverity]) maxSeverity = severity;
      const costs: Partial<Record<ComponentKind, number>> = CLAIMS_PARAMETERS.replacementCostTwd;
      const cost = costs[component.kind];
      if (cost === undefined) continue;
      pdBreakdown.push({
        componentId: component.id, kind: component.kind, severity,
        amountTwd: Math.round(cost * CLAIMS_PARAMETERS.costFractionBySeverity[severity]),
      });
    }

    const awaitingInspection = suspected.moduleCount + suspected.unitCount + suspected.equipmentIds.length > 0;
    const estimatedRepairDays = unavailableAcKw > 0 ? Math.max(
      CLAIMS_PARAMETERS.restorationDaysBySeverity[maxSeverity],
      awaitingInspection ? CLAIMS_PARAMETERS.inspectionDays : 0,
    ) : 0;
    return {
      physicallyDamagedPanels: confirmed.moduleCount,
      physicallyDamagedUnits: confirmed.unitCount,
      confirmedPhysicalDamage: confirmed,
      suspectedDamage: suspected,
      incidentExposed: exposed,
      electricallyUnavailable: {
        dcKwp: unavailableDcKwp, acKw: unavailableAcKw,
        moduleCount: unavailableModules, moduleIds: offlineModuleIds,
      },
      unavailableDcKwp,
      unavailableAcKw,
      pdBreakdown,
      propertyDamageTwd: pdBreakdown.reduce((total, item) => total + item.amountTwd, 0),
      estimatedRepairDays,
      // 與 LossCalculator 的 BI 毛額採相同公式與運算順序。
      biEstimate: unavailableAcKw * CLAIMS_PARAMETERS.dailyPeakSunHours * CLAIMS_PARAMETERS.performanceRatio
        * CLAIMS_PARAMETERS.feedInTariffTwdPerKwh * estimatedRepairDays,
    };
  }
}
