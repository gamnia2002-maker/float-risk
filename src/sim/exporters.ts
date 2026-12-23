import type { SimulationSnapshot } from './engine';
import { ASSUMPTION_NOTICE, LOSS_DISCLAIMER, sanitizeLossInputs, type LossAssessment, type LossInputs } from './lossCalculator';
import { ATTRIBUTION, SURVEY_GUIDANCE } from './surveyGuidance';
import type { AssetGroup, IncidentType } from './types';

export type ExportLanguage = 'zh' | 'en';

const amount = (value: number): string => Math.round(value).toLocaleString('en-US');

function listIncidents(snapshot: SimulationSnapshot) {
  const incidents = new Map<number, { id: number; type: string; startTime: number }>();
  for (const event of snapshot.causalEvents) {
    if (!incidents.has(event.incidentId)) {
      incidents.set(event.incidentId, { id: event.incidentId, type: event.incidentType, startTime: event.time });
    }
  }
  return [...incidents.values()];
}

export function buildExecutiveSummary(
  snapshot: SimulationSnapshot, inputs: LossInputs, result: LossAssessment, lang: ExportLanguage,
): string {
  const t = (zh: string, en: string) => (lang === 'zh' ? zh : en);
  const value = sanitizeLossInputs(inputs);
  const { loss, insulationTelemetry: telemetry } = snapshot;
  const incidents = listIncidents(snapshot).map(incident => {
    const title = Object.hasOwn(SURVEY_GUIDANCE, incident.type)
      ? SURVEY_GUIDANCE[incident.type as IncidentType].title[lang] : incident.type;
    return `- #${incident.id} ${title} (${incident.startTime.toFixed(1)} s)`;
  });
  const group = (assets: AssetGroup) => t(
    `模組 ${assets.moduleCount} 片、浮台 ${assets.unitCount} 座、其他設備 ${assets.equipmentIds.length} 件`,
    `modules ${assets.moduleCount}, platforms ${assets.unitCount}, other assets ${assets.equipmentIds.length}`,
  );
  const outage = loss.electricallyUnavailable;
  return [
    t('FLOAT RISK 事故與損失摘要', 'FLOAT RISK Incident and Loss Summary'),
    '',
    t('事故概要', 'Incidents'),
    ...(incidents.length ? incidents : [t('- 目前沒有事故紀錄。', '- No incident recorded.')]),
    t(`模擬時間：${snapshot.time.toFixed(1)} 秒`, `Simulation time: ${snapshot.time.toFixed(1)} s`),
    ...(telemetry.affectedComponentId ? [t(
      `絕緣電阻：${telemetry.currentRisoMohm} MΩ（${telemetry.affectedComponentId}；${telemetry.thresholdLabel.zh} ${telemetry.thresholdMohm} MΩ）`,
      `Insulation resistance: ${telemetry.currentRisoMohm} MΩ (${telemetry.affectedComponentId}; ${telemetry.thresholdLabel.en} ${telemetry.thresholdMohm} MΩ)`,
    )] : []),
    '',
    t('四維損失分類（各維度獨立，不可直接相加）', 'Four-dimension classification (independent views, do not add together)'),
    `- ${t('確認實體受損', 'Confirmed physical damage')}: ${group(loss.confirmedPhysicalDamage)}`,
    `- ${t('疑似受損待檢', 'Suspected, pending inspection')}: ${group(loss.suspectedDamage)}`,
    `- ${t('事故曝露', 'Incident exposed')}: ${group(loss.incidentExposed)}`,
    `- ${t('電氣不可用', 'Electrically unavailable')}: ${t(
      `DC ${outage.dcKwp} kWp、AC ${outage.acKw} kW、模組 ${outage.moduleCount} 片`,
      `DC ${outage.dcKwp} kWp, AC ${outage.acKw} kW, modules ${outage.moduleCount}`,
    )}`,
    '',
    t('損失估算（新台幣）', 'Loss estimate (TWD)'),
    `- ${t('PD 毛額', 'Gross PD')}: ${amount(result.grossPdTwd)}`,
    `- ${t('PD 自負額', 'PD deductible')}: ${amount(value.pdDeductibleTwd)}`,
    `- ${t('PD 淨額', 'Net PD')}: ${amount(result.netPdTwd)}`,
    `- ${t('BI 淨額', 'Net BI')}: ${amount(result.netBiTwd)} ${t(
      `（計算天數 ${result.billableBiDays} 天，修復 ${value.repairDays} 天，等待期 ${value.biWaitingPeriodDays} 天）`,
      `(billable days ${result.billableBiDays}; repair days ${value.repairDays}, waiting period ${value.biWaitingPeriodDays})`,
    )}`,
    `- ${t('PD 與 BI 淨額合計', 'Total net PD and BI')}: ${amount(result.totalNetTwd)}`,
    `- ${t('待檢模組潛在金額（未計入）', 'Pending-inspection exposure (not included)')}: ${amount(result.pendingInspectionExposureTwd)}`,
    '',
    `${t('假設聲明', 'Assumptions')}: ${ASSUMPTION_NOTICE[lang]}`,
    `${t('聲明', 'Disclaimer')}: ${LOSS_DISCLAIMER[lang]}`,
    `${t('整理', 'Prepared by')}: ${ATTRIBUTION}`,
  ].join('\n');
}

export function buildJsonExport(snapshot: SimulationSnapshot, inputs: LossInputs, result: LossAssessment): string {
  const { loss } = snapshot;
  return JSON.stringify({
    application: 'FLOAT RISK',
    attribution: ATTRIBUTION,
    disclaimer: LOSS_DISCLAIMER,
    assumptionNotice: ASSUMPTION_NOTICE,
    incidentState: {
      tick: snapshot.tick,
      time: snapshot.time,
      incidents: listIncidents(snapshot),
      activeIncidentIds: snapshot.activeIncidentIds,
      environment: snapshot.environment,
      insulationTelemetry: snapshot.insulationTelemetry,
    },
    causalTimeline: snapshot.causalEvents,
    classification: {
      confirmedPhysicalDamage: loss.confirmedPhysicalDamage,
      suspectedDamage: loss.suspectedDamage,
      incidentExposed: loss.incidentExposed,
      electricallyUnavailable: loss.electricallyUnavailable,
    },
    assumptions: sanitizeLossInputs(inputs),
    assessment: result,
  }, null, 2);
}

function csvCell(value: string | number): string {
  const cell = String(value);
  return /[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

export function buildCsvExport(
  snapshot: SimulationSnapshot, inputs: LossInputs, result: LossAssessment, lang: ExportLanguage,
): string {
  const t = (zh: string, en: string) => (lang === 'zh' ? zh : en);
  const value = sanitizeLossInputs(inputs);
  const reference = t('元件參考明細（不另加總）', 'Component reference (not additive)');
  const rows: (string | number)[][] = [
    [t('類別', 'Section'), t('項目', 'Item'), t('數量', 'Quantity'), t('單位', 'Unit'), t('金額 TWD', 'Amount TWD')],
    ['PD', t('模組更換', 'Module replacement'), value.replacementModuleCount, t('片', 'modules'), result.moduleReplacementTwd],
    ['PD', t('其他設備修復', 'Other equipment repair'), '', '', value.otherEquipmentRepairTwd],
    ['PD', t('檢測與勘查', 'Inspection and survey'), '', '', value.inspectionSurveyCostTwd],
    ['PD', t('PD 毛額', 'Gross PD'), '', '', result.grossPdTwd],
    ['PD', t('PD 自負額', 'PD deductible'), '', '', value.pdDeductibleTwd],
    ['PD', t('PD 淨額', 'Net PD'), '', '', result.netPdTwd],
    ['PD', t('待檢模組潛在金額（未計入）', 'Pending-inspection exposure (not included)'),
      value.pendingInspectionModuleCount, t('片', 'modules'), result.pendingInspectionExposureTwd],
    ...snapshot.loss.pdBreakdown.map(item => [reference, `${item.componentId}, ${item.severity}`, 1, item.kind, item.amountTwd]),
    ['BI', t('不可用 AC 容量', 'Unavailable AC'), value.unavailableAcKw, 'kW', ''],
    ['BI', t('每日有效日照', 'Daily peak sun hours'), value.dailyPeakSunHours, 'h', ''],
    ['BI', t('性能比', 'Performance ratio'), value.performanceRatio, '', ''],
    ['BI', t('每日發電損失', 'Daily generation loss'), result.dailyGenerationLossKwh, 'kWh', ''],
    ['BI', t('躉購費率', 'Tariff'), value.tariffTwdPerKwh, 'TWD/kWh', ''],
    ['BI', t('修復天數', 'Repair days'), value.repairDays, t('天', 'days'), ''],
    ['BI', t('等待期', 'Waiting period'), value.biWaitingPeriodDays, t('天', 'days'), ''],
    ['BI', t('BI 毛額', 'Gross BI'), value.repairDays, t('天', 'days'), result.grossBiTwd],
    ['BI', t('BI 淨額', 'Net BI'), result.billableBiDays, t('天', 'days'), result.netBiTwd],
    [t('假設聲明', 'Assumptions'), ASSUMPTION_NOTICE[lang], '', '', ''],
    [t('聲明', 'Disclaimer'), LOSS_DISCLAIMER[lang], '', '', ''],
    [t('整理', 'Prepared by'), ATTRIBUTION, '', '', ''],
  ];
  return `\uFEFF${rows.map(row => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
