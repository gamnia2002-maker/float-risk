import { CLAIMS_PARAMETERS } from './config';
import type { SimulationSnapshot } from './engine';
import type { BilingualText } from './types';

export interface LossInputs {
  replacementModuleCount: number;
  pendingInspectionModuleCount: number;
  unitModuleCostTwd: number;
  otherEquipmentRepairTwd: number;
  inspectionSurveyCostTwd: number;
  pdDeductibleTwd: number;
  unavailableAcKw: number;
  repairDays: number;
  dailyPeakSunHours: number;
  performanceRatio: number;
  tariffTwdPerKwh: number;
  biWaitingPeriodDays: number;
}

export interface LossAssessment {
  moduleReplacementTwd: number;
  grossPdTwd: number;
  netPdTwd: number;
  /** 待檢模組若全數需更換的金額，僅供參考，不計入 PD。 */
  pendingInspectionExposureTwd: number;
  dailyGenerationLossKwh: number;
  billableBiDays: number;
  grossBiTwd: number;
  netBiTwd: number;
  totalNetTwd: number;
}

export const LOSS_DISCLAIMER: Readonly<BilingualText> = {
  zh: '本試算僅採示範模擬假設，並非實際保險理賠金額、賠付承諾或公證結果。',
  en: 'Illustrative simulation assumptions only. This is not actual insurance indemnity, a coverage commitment, or a loss adjustment.',
};

export const ASSUMPTION_NOTICE: Readonly<BilingualText> = {
  zh: '所有單價、修復天數與門檻皆為示範假設參數，不代表實際保險賠款',
  en: 'All unit prices, durations, and thresholds are illustrative simulation assumptions only and do not represent actual insurance indemnity.',
};

const safe =(value: number, max = Number.MAX_SAFE_INTEGER): number =>
  Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0;

const grossPd = (value: LossInputs): number => value.replacementModuleCount * value.unitModuleCostTwd
  + value.otherEquipmentRepairTwd + value.inspectionSurveyCostTwd;

/**
 * 將負值與非有限值歸零；模組數取整數，日照時數與性能比限制在物理上限內。
 * 例外：自負額與等待期為 +Infinity 時限縮為 PD 毛額與修復天數，避免歸零後反而增加賠付。
 */
export function sanitizeLossInputs(inputs: LossInputs): LossInputs {
  const value: LossInputs = {
    replacementModuleCount: Math.floor(safe(inputs.replacementModuleCount)),
    pendingInspectionModuleCount: Math.floor(safe(inputs.pendingInspectionModuleCount)),
    unitModuleCostTwd: safe(inputs.unitModuleCostTwd),
    otherEquipmentRepairTwd: safe(inputs.otherEquipmentRepairTwd),
    inspectionSurveyCostTwd: safe(inputs.inspectionSurveyCostTwd),
    pdDeductibleTwd: safe(inputs.pdDeductibleTwd),
    unavailableAcKw: safe(inputs.unavailableAcKw),
    repairDays: safe(inputs.repairDays),
    dailyPeakSunHours: safe(inputs.dailyPeakSunHours, 24),
    performanceRatio: safe(inputs.performanceRatio, 1),
    tariffTwdPerKwh: safe(inputs.tariffTwdPerKwh),
    biWaitingPeriodDays: safe(inputs.biWaitingPeriodDays),
  };
  if (inputs.pdDeductibleTwd === Number.POSITIVE_INFINITY) value.pdDeductibleTwd = grossPd(value);
  if (inputs.biWaitingPeriodDays === Number.POSITIVE_INFINITY) value.biWaitingPeriodDays = value.repairDays;
  return value;
}

export function createDefaultLossInputs(snapshot: SimulationSnapshot): LossInputs {
  const { loss } = snapshot;
  const pending = loss.suspectedDamage.moduleCount;
  const needsSurvey = [loss.confirmedPhysicalDamage, loss.suspectedDamage]
    .some(group => group.moduleCount + group.unitCount + group.equipmentIds.length > 0);
  return {
    replacementModuleCount: loss.confirmedPhysicalDamage.moduleCount,
    pendingInspectionModuleCount: pending,
    unitModuleCostTwd: CLAIMS_PARAMETERS.replacementCostTwd.module,
    // 模組另以片數計價，此處排除以免重複計損。
    otherEquipmentRepairTwd: loss.pdBreakdown
      .filter(item => item.kind !== 'module')
      .reduce((total, item) => total + item.amountTwd, 0),
    inspectionSurveyCostTwd: needsSurvey
      ? CLAIMS_PARAMETERS.inspectionBaseTwd + pending * CLAIMS_PARAMETERS.inspectionPerModuleTwd : 0,
    pdDeductibleTwd: CLAIMS_PARAMETERS.pdDeductibleTwd,
    unavailableAcKw: loss.electricallyUnavailable.acKw,
    repairDays: loss.estimatedRepairDays,
    dailyPeakSunHours: CLAIMS_PARAMETERS.dailyPeakSunHours,
    performanceRatio: CLAIMS_PARAMETERS.performanceRatio,
    tariffTwdPerKwh: CLAIMS_PARAMETERS.feedInTariffTwdPerKwh,
    biWaitingPeriodDays: CLAIMS_PARAMETERS.biWaitingPeriodDays,
  };
}

export function calculateLossAssessment(inputs: LossInputs): LossAssessment {
  const value = sanitizeLossInputs(inputs);
  const moduleReplacementTwd = value.replacementModuleCount * value.unitModuleCostTwd;
  const grossPdTwd = grossPd(value);
  const netPdTwd = Math.max(0, grossPdTwd - value.pdDeductibleTwd);
  const dailyGenerationLossKwh = value.unavailableAcKw * value.dailyPeakSunHours * value.performanceRatio;
  const billableBiDays = Math.max(0, value.repairDays - value.biWaitingPeriodDays);
  const grossBiTwd = dailyGenerationLossKwh * value.tariffTwdPerKwh * value.repairDays;
  const netBiTwd = dailyGenerationLossKwh * value.tariffTwdPerKwh * billableBiDays;
  return {
    moduleReplacementTwd,
    grossPdTwd,
    netPdTwd,
    pendingInspectionExposureTwd: value.pendingInspectionModuleCount * value.unitModuleCostTwd,
    dailyGenerationLossKwh,
    billableBiDays,
    grossBiTwd,
    netBiTwd,
    totalNetTwd: netPdTwd + netBiTwd,
  };
}
