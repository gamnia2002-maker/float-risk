import { SITE_LAYOUT, WATER_Y } from '../config';
import { targetUnit, type IncidentContext, type IncidentHandler } from './types';

/** 浮台的簡化浮力彈簧阻尼體：沉降、俯仰與橫搖各為一個自由度。 */
interface Body {
  sink: number;
  tiltX: number;
  tiltZ: number;
  sinkRate: number;
  tiltXRate: number;
  tiltZRate: number;
  /** 浸水程度為 1 時的平衡姿態。 */
  rest: { sink: number; tiltX: number; tiltZ: number };
}

const SPRING = 6;
const DAMPING = 3.5;
const FLOOD_SECONDS = 2.5;
const CASCADE_LOAD = 0.85;
/** 鄰座跟著下沉會卸載，剪斷上限須低於卸載後的峰值載重。 */
const SHEAR_LOAD = 1.02;
const SUBMERGE_HEIGHT = WATER_Y + 0.1;
const DURATION = 14;

const createBody = (sink: number, tiltX: number, tiltZ: number): Body => ({
  sink: 0, tiltX: 0, tiltZ: 0, sinkRate: 0, tiltXRate: 0, tiltZRate: 0, rest: { sink, tiltX, tiltZ },
});

export const partialSinkingHandler: IncidentHandler = {
  type: 'partialSinking',
  start(context, input) {
    const { registry, structural, rng } = context;
    const source = targetUnit(context, input);
    const explicit = input.componentId ? registry.get(input.componentId) : undefined;
    const point = explicit ? registry.getWorldPosition(explicit) : input.worldPos;
    const center = registry.getWorldPosition(source);
    const halfX = SITE_LAYOUT.unitWidth / 2;
    const halfZ = SITE_LAYOUT.unitLength / 2;
    // 破孔偏心量決定不對稱傾斜方向；接近中線時以種子挑選一側。
    const lean = (offset: number) => {
      const value = Math.max(-1, Math.min(1, offset));
      const side = Math.abs(value) < 0.2 ? (rng.next() < 0.5 ? -1 : 1) : Math.sign(value);
      return side * (0.6 + 0.4 * Math.abs(value));
    };
    const leanX = lean((point.x - center.x) / halfX);
    const leanZ = lean((point.z - center.z) / halfZ);
    const ingress = 0.9 + rng.next() * 0.1;
    const waveFactor = 1 + input.windSpeed / 80;
    const bodies = new Map([[source.id, createBody(0.62, 0.2 * leanZ, -0.2 * leanX)]]);

    registry.damage(source.id, 'major', { punctured: true, rackingSqueezed: true, exposed: true });
    context.effect('ripple', { ...point, y: WATER_Y }, 6, 0.9);
    context.effect('splash', { ...point, y: WATER_Y }, 1.4, 0.6);
    context.emit('floatIngress', {
      zh: '浮筒破孔進水，浮力失衡，浮台開始不對稱下沉。',
      en: 'A punctured float takes on water and the unbalanced platform starts to list and sink.',
    }, [source.id]);

    /** 本事故跳脫的串列；匯流箱判定不得計入其他事故留下的故障。 */
    const trippedStrings = new Set<string>();

    /** 只限制本次增量：不超過浸水平衡姿態，也不回收其他事故既有的位移。 */
    const bounded = (current: number, delta: number, limit: number): number => delta > 0
      ? Math.min(current + delta, Math.max(current, limit))
      : Math.max(current + delta, Math.min(current, -limit));

    function move(ctx: IncidentContext, unitId: string, body: Body, flood: number): void {
      const unit = ctx.registry.require(unitId);
      for (const [axis, rate, key] of [
        ['sink', 'sinkRate', 'sinkY'], ['tiltX', 'tiltXRate', 'tiltX'], ['tiltZ', 'tiltZRate', 'tiltZ'],
      ] as const) {
        const previous = body[axis];
        body[rate] += (SPRING * (body.rest[axis] * flood - previous) - DAMPING * body[rate]) * ctx.dt;
        body[axis] += body[rate] * ctx.dt;
        unit.transform[key] = bounded(unit.transform[key], body[axis] - previous, Math.abs(body.rest[axis]));
      }
    }

    function transferLoad(ctx: IncidentContext, body: Body): void {
      // 僅由破孔浮台向相鄰單元傳遞，不做遞迴連鎖。
      for (const id of structural.getNeighbors(source.id)) {
        const neighbor = registry.require(id);
        const dx = Math.sign(neighbor.position.x - source.position.x);
        const dz = Math.sign(neighbor.position.z - source.position.z);
        const drop = body.sink + body.tiltX * dz * halfZ - body.tiltZ * dx * halfX - (bodies.get(id)?.sink ?? 0);
        const load = Math.max(0, drop) * waveFactor;
        const coupler = structural.updateCouplerLoad(source.id, id, load, SHEAR_LOAD);
        if (!coupler) continue;
        if (load >= CASCADE_LOAD && !bodies.has(id)) {
          // 鄰座被連接銷下拉，朝來源側傾斜。
          bodies.set(id, createBody(0.26, -0.09 * dz, 0.09 * dx));
          registry.flag(id, { exposed: true, inspectionRequired: true });
          neighbor.physicalState.rackingSqueezed = true;
          ctx.effect('ripple', { ...registry.getWorldPosition(neighbor), y: WATER_Y }, 4, 0.6);
          ctx.emit('cascadeDeformation', {
            zh: '連接銷拉剪載重超過門檻，鄰近浮台受牽引變形。',
            en: 'Coupler load exceeds its threshold and drags the neighboring platform into deformation.',
          }, [source.id, id]);
        }
        if (coupler.newlySheared) {
          registry.damage(id, 'minor', { rackingSqueezed: true });
          ctx.emit('couplerShear', {
            zh: '高低差使浮台連接銷剪斷，支架軌道受扭。',
            en: 'The height difference shears the coupler pin and twists the racking rail.',
          }, [source.id, id]);
        }
      }
    }

    function checkSubmersion(ctx: IncidentContext): void {
      for (const panel of registry.ofKind('module')) {
        if (!bodies.has(panel.mountedOn!)) continue;
        registry.flag(panel.id, { exposed: true });
        if (panel.physicalState.submerged) continue;
        const position = registry.getWorldPosition(panel);
        if (position.y >= SUBMERGE_HEIGHT) continue;
        registry.flag(panel.id, { submerged: true, inspectionRequired: true });
        if (ctx.trip(panel.downstreamId!, 'groundFault', {
          zh: '模組與接頭浸水，直流串列保護隔離。',
          en: 'Submerged modules and connectors trip protection and isolate the DC string.',
        }, [panel.id])) {
          trippedStrings.add(panel.downstreamId!);
          ctx.effect('arc', position, 0.6, 0.7, panel.id);
          ctx.effect('ripple', { ...position, y: WATER_Y }, 3, 0.5);
        }
      }
      for (const combiner of registry.ofKind('combiner')) {
        const tripped = ctx.electrical.getUpstream(combiner.id).filter(id => trippedStrings.has(id)).length;
        if (tripped >= 3) ctx.trip(combiner.id, 'protection', {
          zh: '多路串列浸水故障，直流匯流箱保護隔離。',
          en: 'Several submerged string faults lead protection to isolate the DC combiner.',
        }, [source.id]);
      }
    }

    function loadMoorings(ctx: IncidentContext, flood: number): void {
      for (const line of registry.ofKind('mooringLine')) {
        const unitId = line.unitId!;
        if (!bodies.has(unitId)) continue;
        const load = (unitId === source.id ? 1.15 : 0.6) * flood * waveFactor;
        if (structural.updateMooringTension(line.id, load, ctx.dt).newlySnapped) {
          ctx.emit('mooringSnap', {
            zh: '下沉浮台拉扯繫纜，張力超過上限而斷裂。',
            en: 'The sinking platform overloads a mooring line until it snaps.',
          }, [line.id, unitId, line.anchorId!]);
        }
      }
    }

    return {
      step(ctx, elapsed) {
        const flood = ingress * (1 - Math.exp(-elapsed / FLOOD_SECONDS));
        for (const [id, body] of bodies) move(ctx, id, body, flood);
        transferLoad(ctx, bodies.get(source.id)!);
        checkSubmersion(ctx);
        loadMoorings(ctx, flood);
        if (elapsed >= DURATION) return 'complete';
      },
    };
  },
};
