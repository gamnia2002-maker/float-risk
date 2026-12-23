import { distanceSquared, type ComponentState } from '../types';
import { targetUnit, windVector, type IncidentContext, type IncidentHandler } from './types';

interface BurningPanel {
  panel: ComponentState;
  ignitedAt: number;
  spread: boolean;
}

export const fireHandler: IncidentHandler = {
  type: 'fire',
  start(context, input) {
    const { registry, spatial, structural, rng } = context;
    const explicit = input.componentId ? registry.get(input.componentId) : undefined;
    const unit = targetUnit(context, input);
    const center = explicit ? registry.getWorldPosition(explicit) : input.worldPos;
    const source = explicit?.kind === 'module' ? explicit : spatial.findNearest(center,
      component => component.kind === 'module' && component.mountedOn === unit.id);
    if (!source) return;

    const wind = windVector(input.windDirDeg);
    const ignited = new Map<string, BurningPanel>();
    const burningByUnit = new Map<string, number>();
    const affectedCabinets = new Map<string, number>();
    context.setEnvironment({ windSpeed: input.windSpeed, windDirDeg: input.windDirDeg, typhoonIntensity: 0 });

    function cabinetFire(ctx: IncidentContext, cabinet: ComponentState, cause?: string): void {
      if (affectedCabinets.has(cabinet.id)) return;
      affectedCabinets.set(cabinet.id, ctx.time + 3);
      registry.damage(cabinet.id, 'major', { burning: true });
      const point = registry.getWorldPosition(cabinet);
      ctx.effect('flame', point, 3, 0.9, cabinet.id);
      ctx.effect('smoke', point, 9, 1, cabinet.id);
      ctx.emit('cabinetFire', {
        zh: '電氣設備箱體受火勢波及並受損。',
        en: 'Fire reaches and damages the electrical cabinet.',
      }, cause ? [cause, cabinet.id] : [cabinet.id]);
      ctx.trip(cabinet.id, 'protection', cabinet.kind === 'combiner' ? {
        zh: '受火勢波及的直流匯流箱啟動保護跳脫。',
        en: 'Protection trips the fire-affected DC combiner.',
      } : {
        zh: '受火勢波及的變流器啟動保護跳脫。',
        en: 'Protection trips the fire-affected inverter.',
      }, cause ? [cause] : []);
    }

    function ignite(ctx: IncidentContext, panel: ComponentState, elapsed: number, cause?: string): void {
      ignited.set(panel.id, { panel, ignitedAt: elapsed, spread: false });
      registry.damage(panel.id, 'destroyed', { burning: true, hotSpot: true });
      const point = registry.getWorldPosition(panel);
      // 熱影響範圍：3.5 m 內列為曝露，2.2 m 內另需 EL／IR 檢測。
      for (const nearby of spatial.findWithinRadius(point, 3.5, item => item.kind === 'module')) {
        const close = distanceSquared(point, registry.getWorldPosition(nearby)) <= 2.2 ** 2;
        registry.flag(nearby.id, close ? { exposed: true, inspectionRequired: true } : { exposed: true });
      }
      ctx.effect('flame', point, 3, 0.8, panel.id);
      ctx.effect('smoke', point, 8, 0.9, panel.id);
      ctx.emit(cause ? 'fireSpread' : 'ignition', cause ? {
        zh: '火勢蔓延至鄰近模組。',
        en: 'The fire spreads to a nearby PV module.',
      } : {
        zh: '太陽能模組起火，產生火焰與濃煙。',
        en: 'A PV module ignites, producing flames and smoke.',
      }, cause ? [cause, panel.id] : [panel.id]);
      if (panel.downstreamId && ctx.trip(panel.downstreamId, 'dcArc', {
        zh: '直流電弧觸發受災串列的保護跳脫。',
        en: 'A DC arc triggers protection on the affected string.',
      }, [panel.id])) {
        ctx.effect('arc', point, 0.6, 1, panel.id);
      }
      const supportId = panel.mountedOn;
      if (!supportId) return;
      const count = (burningByUnit.get(supportId) ?? 0) + 1;
      burningByUnit.set(supportId, count);
      if (count >= 2) {
        const support = registry.require(supportId);
        registry.damage(support.id, count >= 6 ? 'destroyed' : 'major', { melted: true });
        support.transform.sinkY = Math.max(support.transform.sinkY, Math.min(0.95, count * 0.105));
        support.transform.tiltX = Math.max(support.transform.tiltX, Math.min(0.55, count * 0.06));
        support.transform.tiltZ = Math.min(support.transform.tiltZ, -Math.min(0.5, count * 0.055));
        if (count === 2) ctx.emit('floatMelt', {
          zh: '高密度聚乙烯浮體受熱熔損，浮台開始下沉與傾斜。',
          en: 'Heat melts the HDPE floats, causing the platform to sink and tilt.',
        }, [panel.id, supportId]);
      }
      if (count >= 4) {
        const cabinet = spatial.findNearest(point, component => component.kind === 'combiner' || component.kind === 'inverter');
        if (cabinet && distanceSquared(point, cabinet.position) <= (3.1 + input.windSpeed * 0.11) ** 2) {
          cabinetFire(ctx, cabinet, panel.id);
        }
      }
    }

    if (explicit?.kind === 'combiner' || explicit?.kind === 'inverter') cabinetFire(context, explicit);
    else ignite(context, source, 0);

    return {
      step(ctx, elapsed) {
        if (!ignited.size && elapsed >= 1.1
          && distanceSquared(center, registry.getWorldPosition(source)) <= (3.1 + input.windSpeed * 0.11) ** 2) {
          ignite(ctx, source, elapsed, explicit?.id);
        }
        for (const fire of ignited.values()) {
          const age = elapsed - fire.ignitedAt;
          if (age >= 3) fire.panel.physicalState.burning = false;
          if (fire.spread || age < 0.7 || elapsed > 12 || ignited.size >= 36) continue;
          fire.spread = true;
          const id = fire.panel.mountedOn!;
          const reachable = new Set([id, ...structural.getNeighbors(id, true)]);
          const point = registry.getWorldPosition(fire.panel);
          const candidates = spatial.findWithinRadius(point, 7, panel =>
            panel.kind === 'module' && reachable.has(panel.mountedOn!) && !ignited.has(panel.id));
          const ranked = candidates.map(panel => {
            const candidate = registry.getWorldPosition(panel);
            const range = Math.max(0.1, Math.sqrt(distanceSquared(point, candidate)));
            const downwind = ((candidate.x - point.x) * wind.x + (candidate.z - point.z) * wind.z) / range;
            return { panel, range, downwind, score: range - downwind * Math.min(5, input.windSpeed * 0.28) };
          }).sort((a, b) => a.score - b.score);
          for (const candidate of ranked.slice(0, 2)) {
            if (ignited.size >= 36) break;
            const probability = candidate.range < 2.1 ? 1 : 0.24 + Math.max(0, candidate.downwind) * 0.5;
            if (rng.next() < probability) ignite(ctx, candidate.panel, elapsed, fire.panel.id);
          }
        }
        for (const [id, expiresAt] of affectedCabinets) {
          if (ctx.time >= expiresAt) registry.require(id).physicalState.burning = false;
        }
        if (!ignited.size && elapsed >= 3) return 'complete';
        if (elapsed >= 15) {
          for (const { panel } of ignited.values()) panel.physicalState.burning = false;
          return 'complete';
        }
      },
    };
  },
};
