import { INSULATION_SCENARIO } from '../config';
import type { ComponentState } from '../types';
import type { IncidentContext, IncidentHandler, ResolvedIncident } from './types';

const ISOLATION_DELAY = 1.2;
const DURATION = 12;

/** 進水位置：匯流箱、串列接頭，或交流電纜。其他點擊位置取最近的匯流箱。 */
function ingressPoint(context: IncidentContext, input: ResolvedIncident): ComponentState {
  const { registry, spatial } = context;
  const target = input.componentId ? registry.get(input.componentId) : undefined;
  if (target?.kind === 'combiner' || target?.kind === 'string' || target?.kind === 'acTrunk') return target;
  if (target?.kind === 'module' || target?.kind === 'inverter') return registry.require(target.downstreamId!);
  if (target?.kind === 'unit') return registry.ofKind('string').find(item => item.mountedOn === target.id)!;
  return spatial.findNearest(input.worldPos, item => item.kind === 'combiner')!;
}

/**
 * 絕緣劣化事故。只改變電氣診斷、曝露與待檢旗標，
 * 絕不提升任何元件的實體受損等級。
 */
export const waterIngressHandler: IncidentHandler = {
  type: 'waterIngress',
  start(context, input) {
    const { registry, electrical, rng } = context;
    const origin = ingressPoint(context, input);
    const inverterId = origin.kind === 'acTrunk'
      ? registry.ofKind('inverter').find(item => item.downstreamId === origin.id)!.id
      : origin.kind === 'combiner'
        ? origin.downstreamId!
        : registry.require(origin.downstreamId!).downstreamId!;
    const trunk = registry.require(inverterId).downstreamId!;

    // 受影響迴路：由進水點向下游到交流主幹，匯流箱另含其串列。
    const circuit = new Set<string>([origin.id]);
    if (origin.kind === 'combiner') for (const id of electrical.getUpstream(origin.id)) circuit.add(id);
    if (origin.kind === 'string') circuit.add(origin.downstreamId!);
    circuit.add(inverterId);
    circuit.add(trunk);

    // 僅串列接頭進水時，該串模組需做絕緣複測；匯流箱或電纜進水時只有設備本體待檢。
    registry.flag(origin.id, { exposed: true, inspectionRequired: true });
    if (origin.kind === 'string') {
      for (const id of electrical.getUpstream(origin.id)) registry.flag(id, { exposed: true, inspectionRequired: true });
    }

    const { baselineRisoMohm, floorRisoMohm, warningRisoMohm, thresholdMohm, decaySeconds, sampleSeconds } = INSULATION_SCENARIO;
    const decay = decaySeconds * (0.9 + rng.next() * 0.2);
    let warned = false;
    let faultedAt: number | undefined;
    let isolated = false;
    let nextSample: number = sampleSeconds;
    context.recordInsulation(origin.id, baselineRisoMohm, true);
    context.emit('moistureIngress', {
      zh: '水氣侵入電纜、接頭或匯流箱，外觀完好但絕緣電阻開始下降。',
      en: 'Moisture enters a cable, connector, or combiner; it looks intact but insulation resistance starts to fall.',
    }, [origin.id]);

    return {
      step(ctx, elapsed) {
        const risoMohm = Number((floorRisoMohm + (baselineRisoMohm - floorRisoMohm) * Math.exp(-elapsed / decay)).toFixed(4));
        const sample = elapsed >= nextSample - 1e-9;
        if (sample) nextSample += sampleSeconds;
        ctx.recordInsulation(origin.id, risoMohm, sample);
        // 多起事故共用迴路時保留最低絕緣電阻。
        for (const id of circuit) {
          const state = registry.require(id).electricalState;
          state.risoMohm = Math.min(state.risoMohm ?? risoMohm, risoMohm);
        }

        if (!warned && risoMohm <= warningRisoMohm) {
          warned = true;
          for (const id of circuit) electrical.setDiagnostic(id, 'insulationWarning');
          ctx.emit('insulationTrendAlert', {
            zh: '絕緣電阻呈持續下降趨勢，監控系統發出預警。',
            en: 'Monitoring raises an alert on a sustained downward insulation resistance trend.',
          }, [origin.id]);
        }

        if (faultedAt === undefined && risoMohm <= thresholdMohm) {
          faultedAt = elapsed;
          ctx.trip(origin.id, 'insulationFault', {
            zh: '絕緣電阻低於情境模擬門檻，故障迴路保護跳脫。',
            en: 'Insulation resistance crosses the scenario simulation threshold and protection trips the circuit.',
          });
        }

        if (!isolated && faultedAt !== undefined && elapsed >= faultedAt + ISOLATION_DELAY) {
          isolated = true;
          ctx.trip(inverterId, 'protection', {
            zh: '變流器因絕緣異常停止併網，外觀完好的設備大範圍停電。',
            en: 'The inverter stops exporting on the insulation fault, taking visually intact equipment offline.',
          }, [origin.id]);
          electrical.setDiagnostic(origin.id, 'faulted');
          // 進水點即主幹時維持故障標記。
          if (trunk !== origin.id) electrical.setDiagnostic(trunk, 'isolated');
          ctx.emit('circuitIsolated', {
            zh: '故障迴路已隔離，待絕緣電阻複測後再行復歸。',
            en: 'The faulted circuit is isolated pending insulation resistance retesting.',
          }, [origin.id, inverterId, trunk]);
        }

        if (elapsed >= DURATION) return 'complete';
      },
    };
  },
};
