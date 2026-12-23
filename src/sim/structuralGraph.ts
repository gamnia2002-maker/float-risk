import { SITE_LAYOUT, numberedId, unitId } from './config';
import { ComponentRegistry } from './registry';
import { distanceSquared } from './types';

export interface StructuralLink {
  id: string;
  kind: 'coupler' | 'mooring' | 'acTrunk';
  from: string;
  to: string;
  restLength: number;
  load: number;
  peakLoad: number;
  snapped: boolean;
}

export interface CollisionTransfer {
  couplerId: string;
  sheared: boolean;
  transferredImpulse: number;
}

export class StructuralGraph {
  private readonly links: StructuralLink[] = [];
  private readonly couplers = new Map<string, StructuralLink[]>();
  private readonly moorings = new Map<string, StructuralLink>();
  private readonly feeders = new Map<string, StructuralLink>();

  constructor(private readonly registry: ComponentRegistry) {
    const { unitRows, unitColumns } = SITE_LAYOUT;
    for (let row = 0; row < unitRows; row++) {
      for (let col = 0; col < unitColumns; col++) {
        const index = row * unitColumns + col;
        if (col + 1 < unitColumns) this.addCoupler(unitId(index), unitId(index + 1));
        if (row + 1 < unitRows) this.addCoupler(unitId(index), unitId(index + unitColumns));
      }
    }
    for (const line of registry.ofKind('mooringLine')) {
      if (!line.unitId || !line.anchorId) throw new Error(`繫纜端點缺失 / Missing mooring endpoint: ${line.id}`);
      this.moorings.set(line.id, this.addLink(line.id, 'mooring', line.unitId, line.anchorId));
    }
    for (const inverter of registry.ofKind('inverter')) {
      if (!inverter.downstreamId) throw new Error(`變流器出線缺失 / Missing inverter feeder: ${inverter.id}`);
      const trunk = inverter.downstreamId;
      this.feeders.set(trunk, this.addLink(trunk, 'acTrunk', inverter.id, trunk));
    }
  }

  private addLink(id: string, kind: StructuralLink['kind'], from: string, to: string): StructuralLink {
    const a = this.registry.require(from).position;
    const b = this.registry.require(to).position;
    const link = {
      id, kind, from, to, restLength: Math.sqrt(distanceSquared(a, b)), load: 0, peakLoad: 0, snapped: false,
    };
    this.links.push(link);
    return link;
  }

  private addCoupler(from: string, to: string): void {
    const link = this.addLink(numberedId('COUPLER', this.links.length + 1), 'coupler', from, to);
    for (const id of [from, to]) {
      const adjacent = this.couplers.get(id) ?? [];
      adjacent.push(link);
      this.couplers.set(id, adjacent);
    }
  }

  getNeighbors(id: string, includeSheared = false): string[] {
    return (this.couplers.get(id) ?? [])
      .filter(link => includeSheared || !link.snapped)
      .map(link => link.from === id ? link.to : link.from);
  }

  shearCoupler(id: string): boolean {
    const link = this.links.find(candidate => candidate.id === id && candidate.kind === 'coupler');
    if (!link || link.snapped) return false;
    link.snapped = true;
    return true;
  }

  transferCollisionImpulse(from: string, to: string, impulse: number): CollisionTransfer | undefined {
    const link = this.couplers.get(from)?.find(candidate => candidate.from === to || candidate.to === to);
    if (!link || !Number.isFinite(impulse) || impulse <= 0) return undefined;
    const coupled = !link.snapped;
    link.load = impulse;
    link.peakLoad = Math.max(link.peakLoad, impulse);
    const sheared = impulse >= 1.05 && this.shearCoupler(link.id);
    const transferredImpulse = impulse * (coupled ? 0.65 : 0.4);
    const source = this.registry.require(from);
    const target = this.registry.require(to);
    const dx = (target.position.x - source.position.x) / link.restLength;
    const dz = (target.position.z - source.position.z) / link.restLength;
    target.transform.offsetX += dx * transferredImpulse * 0.65;
    target.transform.offsetZ += dz * transferredImpulse * 0.65;
    target.transform.tiltZ += dx * transferredImpulse * 0.18;
    target.transform.tiltX -= dz * transferredImpulse * 0.18;
    if (transferredImpulse >= 0.3) this.registry.damage(to, 'minor', { rackingSqueezed: true });
    return { couplerId: link.id, sheared, transferredImpulse };
  }

  /** 浮台高低差造成的連接銷拉剪載重，達上限即剪斷。 */
  updateCouplerLoad(from: string, to: string, load: number, shearLimit: number): { id: string; newlySheared: boolean } | undefined {
    const link = this.couplers.get(from)?.find(candidate => candidate.from === to || candidate.to === to);
    if (!link || link.snapped) return undefined;
    link.load = Math.max(0, load);
    link.peakLoad = Math.max(link.peakLoad, link.load);
    const newlySheared = link.load >= shearLimit && this.shearCoupler(link.id);
    return { id: link.id, newlySheared };
  }

  updateMooringTension(id: string, waveLoad: number, dt: number): { tension: number; newlySnapped: boolean } {
    const link = this.moorings.get(id);
    if (!link) throw new Error(`找不到繫纜 / Unknown mooring line: ${id}`);
    if (link.snapped) return { tension: 0, newlySnapped: false };
    const unit = this.registry.getWorldPosition(this.registry.require(link.from));
    const anchor = this.registry.getWorldPosition(this.registry.require(link.to));
    const extension = Math.max(0, Math.sqrt(distanceSquared(unit, anchor)) - link.restLength);
    const target = Math.max(0, waveLoad) + extension * 0.42;
    link.load += (target - link.load) * (1 - Math.exp(-3 * dt));
    link.peakLoad = Math.max(link.peakLoad, link.load);
    const line = this.registry.require(id).physicalState;
    line.tension = link.load;
    if (link.load < 1.5) return { tension: link.load, newlySnapped: false };
    link.snapped = true;
    link.load = 0;
    this.registry.damage(id, 'destroyed', { snapped: true, tension: 0 });
    return { tension: 0, newlySnapped: true };
  }

  updateTrunkLoad(id: string, load: number): boolean {
    const link = this.feeders.get(id);
    if (!link || link.snapped) return false;
    link.load = Math.max(0, load);
    link.peakLoad = Math.max(link.peakLoad, link.load);
    if (link.load < 1.5) return false;
    link.snapped = true;
    link.load = 0;
    this.registry.damage(id, 'destroyed', { snapped: true });
    return true;
  }

  snapshot(): StructuralLink[] {
    return this.links.map(link => ({ ...link }));
  }

  reset(): void {
    for (const link of this.links) {
      link.snapped = false;
      link.load = 0;
      link.peakLoad = 0;
    }
  }
}
