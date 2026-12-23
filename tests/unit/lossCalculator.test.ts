import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../../src/sim/engine';
import { buildCsvExport, buildExecutiveSummary, buildJsonExport } from '../../src/sim/exporters';
import {
  calculateLossAssessment, createDefaultLossInputs, LOSS_DISCLAIMER, type LossInputs,
} from '../../src/sim/lossCalculator';
import { SURVEY_GUIDANCE } from '../../src/sim/surveyGuidance';

const BASE: LossInputs = {
  replacementModuleCount: 10, pendingInspectionModuleCount: 4, unitModuleCostTwd: 6_500,
  otherEquipmentRepairTwd: 100_000, inspectionSurveyCostTwd: 35_000, pdDeductibleTwd: 50_000,
  unavailableAcKw: 100, repairDays: 10, dailyPeakSunHours: 4, performanceRatio: 0.8,
  tariffTwdPerKwh: 5, biWaitingPeriodDays: 3,
};

const EM_DASH = String.fromCharCode(0x2014);
// 以片段組合，避免原始碼出現完整的公司或品牌名稱。
const COMPANY_NAMES = new RegExp([
  'Mar' + 'sh', 'Hua' + 'wei', 'Sun' + 'grow', 'LON' + 'Gi', 'Jin' + 'ko', 'Tri' + 'na',
  '華' + '為', '台' + '達', '陽光' + '電源', '隆' + '基', '晶' + '科',
].join('|'), 'i');

function scenario(type = 'impact', componentId = 'MOD-U01-01') {
  const engine = new SimulationEngine();
  engine.triggerIncident({ type, componentId, worldPos: engine.registry.require(componentId).position, seed: 28 });
  engine.step(16);
  const snapshot = engine.getSnapshot();
  const inputs = createDefaultLossInputs(snapshot);
  return { snapshot, inputs, result: calculateLossAssessment(inputs) };
}

/** 最小 RFC 4180 解析器，用於驗證匯出格式。 */
function parseCsv(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\r' && source[i + 1] === '\n') { rows.push([...row, cell]); row = []; cell = ''; i++; }
    else cell += char;
  }
  return rows;
}

describe('損失試算 / Loss calculator', () => {
  it('計算 PD 毛額與淨額 / Computes gross and net property damage', () => {
    expect(calculateLossAssessment(BASE)).toMatchObject({
      moduleReplacementTwd: 65_000, grossPdTwd: 200_000, netPdTwd: 150_000,
    });
  });

  it('計算等待期後的 BI / Computes business interruption after the waiting period', () => {
    const result = calculateLossAssessment(BASE);
    expect(result.dailyGenerationLossKwh).toBeCloseTo(320);
    expect(result.billableBiDays).toBe(7);
    expect(result.grossBiTwd).toBeCloseTo(16_000);
    expect(result.netBiTwd).toBeCloseTo(11_200);
    expect(result.totalNetTwd).toBeCloseTo(161_200);
  });

  it.each([200_000, 200_001, 1e12])('自負額 %d 不使 PD 為負 / Clamps net PD at zero', pdDeductibleTwd => {
    expect(calculateLossAssessment({ ...BASE, pdDeductibleTwd }).netPdTwd).toBe(0);
  });

  it.each([10, 11, 999])('等待期 %d 天時 BI 歸零 / Clamps billable days at zero', biWaitingPeriodDays => {
    expect(calculateLossAssessment({ ...BASE, biWaitingPeriodDays })).toMatchObject({ billableBiDays: 0, netBiTwd: 0 });
  });

  it('負值輸入一律歸零 / Treats every negative input as zero', () => {
    const negative = Object.fromEntries(Object.keys(BASE).map(key => [key, -5])) as unknown as LossInputs;
    for (const value of Object.values(calculateLossAssessment(negative))) expect(value).toBe(0);
  });

  it('處理非有限值與物理上限 / Handles non-finite values and physical caps', () => {
    expect(calculateLossAssessment({ ...BASE, otherEquipmentRepairTwd: Number.NaN }).grossPdTwd).toBe(100_000);
    expect(calculateLossAssessment({ ...BASE, repairDays: Number.POSITIVE_INFINITY }).netBiTwd).toBe(0);
    expect(calculateLossAssessment({ ...BASE, performanceRatio: 3 }).dailyGenerationLossKwh).toBeCloseTo(400);
    expect(calculateLossAssessment({ ...BASE, replacementModuleCount: 2.9 }).moduleReplacementTwd).toBe(13_000);
  });

  it('無限大的自負額與等待期使淨賠付歸零 / Zeroes net payout for infinite deductible and waiting period', () => {
    const result = calculateLossAssessment({
      ...BASE, pdDeductibleTwd: Number.POSITIVE_INFINITY, biWaitingPeriodDays: Number.POSITIVE_INFINITY,
    });
    expect(result).toMatchObject({ netPdTwd: 0, netBiTwd: 0, totalNetTwd: 0, billableBiDays: 0 });
  });

  it('五事故的即時 BI 與模組金額和試算一致 / Matches engine BI and module cost across all incidents', () => {
    for (const type of Object.keys(SURVEY_GUIDANCE)) {
      const { snapshot, result } = scenario(type, 'MOD-U06-12');
      const { loss } = snapshot;
      expect(result.grossBiTwd, type).toBe(loss.biEstimate);
      const modulePd = loss.pdBreakdown.filter(item => item.kind === 'module')
        .reduce((total, item) => total + item.amountTwd, 0);
      expect(result.moduleReplacementTwd, type).toBe(modulePd);
    }
  });

  it('待檢模組僅列參考不入 PD / Keeps pending modules out of property damage', () => {
    const none = calculateLossAssessment({ ...BASE, pendingInspectionModuleCount: 0 });
    const many = calculateLossAssessment({ ...BASE, pendingInspectionModuleCount: 100 });
    expect(many.netPdTwd).toBe(none.netPdTwd);
    expect(many.pendingInspectionExposureTwd).toBe(650_000);
  });

  it('無事故時預設損失為零 / Defaults to zero loss on a clean site', () => {
    const inputs = createDefaultLossInputs(new SimulationEngine().getSnapshot());
    expect(inputs).toMatchObject({ replacementModuleCount: 0, unavailableAcKw: 0, inspectionSurveyCostTwd: 0 });
    expect(calculateLossAssessment(inputs).totalNetTwd).toBe(0);
  });

  it('預設值取自四維分類且不重複計價 / Seeds defaults without pricing modules twice', () => {
    const { snapshot, inputs } = scenario();
    const { loss } = snapshot;
    expect(inputs.replacementModuleCount).toBe(loss.confirmedPhysicalDamage.moduleCount);
    expect(inputs.pendingInspectionModuleCount).toBe(loss.suspectedDamage.moduleCount);
    expect(inputs.unavailableAcKw).toBe(loss.electricallyUnavailable.acKw);
    const modulePd = loss.pdBreakdown.filter(item => item.kind === 'module')
      .reduce((total, item) => total + item.amountTwd, 0);
    expect(inputs.otherEquipmentRepairTwd).toBe(loss.propertyDamageTwd - modulePd);
  });

  it('附雙語免責聲明 / Provides a bilingual disclaimer', () => {
    expect(LOSS_DISCLAIMER.zh).toContain('模擬假設');
    expect(LOSS_DISCLAIMER.en).toContain('Illustrative simulation assumptions only');
    expect(LOSS_DISCLAIMER.en).toContain('not actual insurance indemnity');
  });
});

describe('匯出與勘查指引 / Exports and survey guidance', () => {
  it.each(['zh', 'en'] as const)('產生 %s 摘要 / Builds an executive summary', lang => {
    const { snapshot, inputs, result } = scenario();
    const summary = buildExecutiveSummary(snapshot, inputs, result, lang);
    expect(summary).toContain(SURVEY_GUIDANCE.impact.title[lang]);
    expect(summary).toContain(LOSS_DISCLAIMER[lang]);
    expect(summary).toContain('Gary Chen');
    for (const heading of lang === 'zh'
      ? ['確認實體受損', '疑似受損待檢', '事故曝露', '電氣不可用']
      : ['Confirmed physical damage', 'Suspected, pending inspection', 'Incident exposed', 'Electrically unavailable']) {
      expect(summary).toContain(heading);
    }
  });

  it('JSON 保留事故、因果、分類與使用者假設 / Exports structured JSON with edited assumptions', () => {
    const { snapshot, inputs } = scenario();
    const edited = { ...inputs, repairDays: 21 };
    const data = JSON.parse(buildJsonExport(snapshot, edited, calculateLossAssessment(edited)));
    expect(data.attribution).toBe('Gary Chen');
    expect(data.disclaimer).toEqual(LOSS_DISCLAIMER);
    expect(data.incidentState.incidents).toEqual([{ id: 1, type: 'impact', startTime: 0 }]);
    expect(data.causalTimeline).toEqual(snapshot.causalEvents);
    expect(data.classification.suspectedDamage).toEqual(snapshot.loss.suspectedDamage);
    expect(data.assumptions.repairDays).toBe(21);
  });

  it('CSV 具 BOM、跳脫欄位與 BI 列 / Exports RFC 4180 CSV with a BOM', () => {
    const { snapshot, inputs, result } = scenario();
    const csv = buildCsvExport(snapshot, inputs, result, 'en');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"MOD-U01-01, destroyed"');
    const rows = parseCsv(csv.slice(1));
    expect(rows.every(row => row.length === 5)).toBe(true);
    expect(Number(rows.find(row => row[1] === 'Net PD')![4])).toBe(result.netPdTwd);
    expect(Number(rows.find(row => row[1] === 'Net BI')![4])).toBe(Number(result.netBiTwd.toFixed(2)));
    expect(rows.find(row => row[0] === 'Disclaimer')![1]).toBe(LOSS_DISCLAIMER.en);
  });

  it('匯出去除浮點尾數並在地化中文 CSV / Rounds numbers and localizes the Chinese CSV', () => {
    const { snapshot, inputs } = scenario();
    const edited = { ...inputs, repairDays: 10.3, biWaitingPeriodDays: 3 };
    const result = calculateLossAssessment(edited);
    for (const output of [
      buildCsvExport(snapshot, edited, result, 'zh'), buildExecutiveSummary(snapshot, edited, result, 'zh'),
      buildJsonExport(snapshot, edited, result),
    ]) expect(output).not.toContain('7.300000000000001');
    const rows = parseCsv(buildCsvExport(snapshot, edited, result, 'zh').slice(1));
    expect(rows.every(row => row.length === 5)).toBe(true);
    expect(rows.find(row => row[1] === 'MOD-U01-01, 全損')![3]).toBe('模組');
    expect(rows.filter(row => row[0].startsWith('四維損失分類')).map(row => row[1]))
      .toEqual(['確認實體受損', '疑似受損待檢', '事故曝露', '電氣不可用']);
  });

  it('所有匯出無公司名稱與破折號 / Keeps exports free of company names and em-dashes', () => {
    const outputs = [JSON.stringify(SURVEY_GUIDANCE)];
    for (const type of Object.keys(SURVEY_GUIDANCE)) {
      const { snapshot, inputs, result } = scenario(type, 'MOD-U06-12');
      outputs.push(buildJsonExport(snapshot, inputs, result));
      for (const lang of ['zh', 'en'] as const) {
        outputs.push(buildExecutiveSummary(snapshot, inputs, result, lang));
        outputs.push(buildCsvExport(snapshot, inputs, result, lang));
      }
    }
    for (const output of outputs) {
      expect(output).not.toContain(EM_DASH);
      expect(output).not.toMatch(COMPANY_NAMES);
    }
  });

  it('五事故皆有建議式指引 / Gives advisory guidance for all five incidents', () => {
    expect(Object.keys(SURVEY_GUIDANCE).sort()).toEqual(['fire', 'impact', 'partialSinking', 'typhoon', 'waterIngress']);
    for (const guidance of Object.values(SURVEY_GUIDANCE)) {
      expect(guidance.attribution).toBe('Gary Chen');
      expect(guidance.surveyChecklist.length).toBeGreaterThan(0);
      expect(guidance.lossControl.length).toBeGreaterThan(0);
      for (const item of [...guidance.surveyChecklist, ...guidance.lossControl]) {
        expect(item.zh.startsWith('建議')).toBe(true);
        expect(item.en.startsWith('Consider')).toBe(true);
      }
    }
  });
});
