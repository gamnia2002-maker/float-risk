import { WATER_Y } from '../config';
import { distanceSquared } from '../types';
import { targetUnit, type IncidentHandler } from './types';

export const impactHandler: IncidentHandler = {
  type: 'impact',
  start(context, input) {
    const { registry, spatial, rng } = context;
    const unit = targetUnit(context, input);
    const explicit = input.componentId ? registry.get(input.componentId) : undefined;
    const target = explicit?.kind === 'module' ? explicit : spatial.findNearest(input.worldPos,
      component => component.kind === 'module' && component.mountedOn === unit.id);
    if (!target) return;
    const hitPosition = registry.getWorldPosition(target);
    const waterPosition = { ...input.worldPos, y: WATER_Y };
    context.effect('ripple', waterPosition, 5, 1);
    context.effect('splash', waterPosition, 1.4, 0.95);
    context.emit('impactContact', {
      zh: '硬物撞擊浮台，水面出現飛濺與漣漪。',
      en: 'A solid object strikes the floating platform, creating splash and ripples.',
    }, [unit.id, target.id]);

    const panels = spatial.findWithinRadius(hitPosition, 1.9,
      component => component.kind === 'module' && component.mountedOn === unit.id);
    const affectedStrings = new Map<string, string[]>();
    const shattered: string[] = [];
    const cracked: string[] = [];
    for (const panel of panels) {
      const breaks = panel.id === target.id
        || (distanceSquared(hitPosition, registry.getWorldPosition(panel)) < 2.1 && rng.next() < 0.36);
      // 未破裂的鄰近模組僅列為微裂紋風險，待 EL／IR 檢測確認。
      registry.damage(panel.id, breaks ? 'destroyed' : 'intact', {
        shattered: breaks || panel.physicalState.shattered, microCracked: true, hotSpot: true,
        exposed: true, inspectionRequired: true,
      });
      (breaks ? shattered : cracked).push(panel.id);
      if (panel.downstreamId) {
        const sources = affectedStrings.get(panel.downstreamId) ?? [];
        sources.push(panel.id);
        affectedStrings.set(panel.downstreamId, sources);
      }
    }
    context.emit('panelFracture', {
      zh: '撞擊造成模組破裂。',
      en: 'The impact shatters PV modules.',
    }, shattered);
    if (cracked.length) context.emit('panelMicrocracks', {
      zh: '鄰近模組出現微裂紋與熱斑風險。',
      en: 'Nearby modules develop microcracks and hot-spot risk.',
    }, cracked);
    registry.damage(unit.id, 'major', { punctured: true, rackingSqueezed: true });
    unit.transform.sinkY = Math.max(unit.transform.sinkY, 0.19);
    unit.transform.tiltX += (hitPosition.z - unit.position.z) * 0.047;
    unit.transform.tiltZ -= (hitPosition.x - unit.position.x) * 0.05;
    context.emit('floatPuncture', {
      zh: '浮體穿孔，支架擠壓變形，浮台局部下沉並傾斜。',
      en: 'The float is punctured, racking compresses, and the platform lists and sinks locally.',
    }, [unit.id]);
    for (const [stringId, causes] of affectedStrings) {
      context.trip(stringId, 'groundFault', {
        zh: '受撞擊的直流串列觸發接地故障保護。',
        en: 'Ground-fault protection trips the affected DC string.',
      }, causes);
    }
  },
};
