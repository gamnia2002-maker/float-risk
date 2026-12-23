import { CLAIMS_PARAMETERS, SITE_RATINGS } from './config';
import { ComponentRegistry } from './registry';
import { DAMAGE_ORDER, type ComponentKind, type ComponentState, type DamageSeverity, type LossSummary, type TripReason } from './types';

const ELECTRICAL_ORDER: readonly ComponentKind[] = [
  'module', 'string', 'combiner', 'inverter', 'acTrunk',
  'lvSwitchgear', 'transformer', 'mvSwitchgear', 'gridTie',
];

interface ElectricalEdge {
  from: string;
  to: string;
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
    if (!ELECTRICAL_ORDER.includes(component.kind) || component.electricalState.tripReason) return false;
    component.electricalState.tripReason = reason;
    component.electricalState.status = 'tripped';
    return true;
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
  }

  getLossSummary(): LossSummary {
    const modules = this.registry.ofKind('module');
    const unavailableModules = modules.filter(module => module.electricalState.availableDcKwp === 0).length;
    const unavailableDcKwp = Number((unavailableModules * SITE_RATINGS.moduleKwp).toFixed(6));
    const exportedAcKw = this.registry.get('GRID-TIE-01')?.electricalState.availableAcKw ?? 0;
    const unavailableAcKw = Math.min(SITE_RATINGS.acKw, Math.max(0, SITE_RATINGS.acKw - exportedAcKw));
    const pdBreakdown: LossSummary['pdBreakdown'] = [];
    let maxSeverity: DamageSeverity = 'intact';
    for (const component of this.registry) {
      const { severity } = component.physicalState;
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

    const estimatedRepairDays = unavailableAcKw > 0 ? CLAIMS_PARAMETERS.restorationDaysBySeverity[maxSeverity] : 0;
    return {
      physicallyDamagedPanels: modules.filter(module => module.physicalState.severity !== 'intact').length,
      physicallyDamagedUnits: this.registry.ofKind('unit').filter(unit => unit.physicalState.severity !== 'intact').length,
      unavailableDcKwp,
      unavailableAcKw,
      pdBreakdown,
      propertyDamageTwd: pdBreakdown.reduce((total, item) => total + item.amountTwd, 0),
      estimatedRepairDays,
      biEstimate: unavailableAcKw * CLAIMS_PARAMETERS.dailyPeakSunHours
        * CLAIMS_PARAMETERS.feedInTariffTwdPerKwh * estimatedRepairDays,
    };
  }
}
