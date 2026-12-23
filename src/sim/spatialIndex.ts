import { ComponentRegistry } from './registry';
import { distanceSquared, type ComponentState, type Vec3 } from './types';

export type ComponentFilter = (component: ComponentState) => boolean;

function segmentDistanceSquared(point: Vec3, a: Vec3, b: Vec3): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dy * dy + dz * dz;
  if (!lengthSquared) return distanceSquared(point, a);
  const projection = ((point.x - a.x) * dx + (point.y - a.y) * dy + (point.z - a.z) * dz) / lengthSquared;
  const t = Math.min(1, Math.max(0, projection));
  return distanceSquared(point, { x: a.x + t * dx, y: a.y + t * dy, z: a.z + t * dz });
}

export class SpatialIndex {
  constructor(private readonly registry: ComponentRegistry) {}

  findNearest(pos: Vec3, filter?: ComponentFilter): ComponentState | undefined {
    let nearest: ComponentState | undefined;
    let bestDistance = Infinity;
    for (const component of this.registry) {
      if (filter && !filter(component)) continue;
      const distance = this.distanceSquared(pos, component);
      if (distance < bestDistance) {
        nearest = component;
        bestDistance = distance;
      }
    }
    return nearest;
  }

  findWithinRadius(pos: Vec3, radius: number, filter?: ComponentFilter): ComponentState[] {
    if (radius < 0 || Number.isNaN(radius)) return [];
    const radiusSquared = radius * radius;
    const matches: { component: ComponentState; distance: number }[] = [];
    for (const component of this.registry) {
      if (filter && !filter(component)) continue;
      const distance = this.distanceSquared(pos, component);
      if (distance <= radiusSquared) matches.push({ component, distance });
    }
    return matches.sort((a, b) => a.distance - b.distance).map(match => match.component);
  }

  private distanceSquared(pos: Vec3, component: ComponentState): number {
    const path = this.registry.getWorldPath(component);
    if (!path || path.length < 2) return distanceSquared(pos, this.registry.getWorldPosition(component));
    let closest = Infinity;
    for (let index = 1; index < path.length; index++) {
      closest = Math.min(closest, segmentDistanceSquared(pos, path[index - 1], path[index]));
    }
    return closest;
  }
}
