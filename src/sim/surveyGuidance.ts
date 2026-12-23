import type { BilingualText, IncidentType } from './types';

export const ATTRIBUTION = 'Gary Chen';

export interface IncidentGuidance {
  title: BilingualText;
  surveyChecklist: readonly BilingualText[];
  lossControl: readonly BilingualText[];
  attribution: typeof ATTRIBUTION;
}

const text = (zh: string, en: string): BilingualText => ({ zh, en });

export const SURVEY_GUIDANCE: Readonly<Record<IncidentType, IncidentGuidance>> = {
  fire: {
    title: text('火災', 'Fire'),
    surveyChecklist: [
      text('建議先確認直流側已隔離並量測殘壓，再進入浮台勘查。', 'Consider confirming DC isolation and residual voltage before boarding the platforms.'),
      text('建議逐片記錄燒毀與熔損範圍，並對鄰近受熱模組做 EL 與 IR 檢測。', 'Consider logging burned and melted areas panel by panel, with EL and IR tests on nearby heat-exposed modules.'),
      text('建議保全起火點接頭、匯流箱與監控紀錄，供原因鑑定。', 'Consider preserving origin connectors, combiner parts, and monitoring logs for cause analysis.'),
    ],
    lossControl: [
      text('建議定期以熱影像巡檢直流接頭與匯流箱。', 'Consider periodic thermal imaging of DC connectors and combiners.'),
      text('建議評估直流電弧偵測與浮台間的防火間距。', 'Consider DC arc detection and fire separation between platforms.'),
    ],
    attribution: ATTRIBUTION,
  },
  impact: {
    title: text('硬物撞擊', 'Hard object impact'),
    surveyChecklist: [
      text('建議拍攝撞擊點、漂流物與浮體破孔，並記錄吃水變化。', 'Consider photographing the impact point, debris, and float puncture, and recording changes in draft.'),
      text('建議對撞擊點周邊模組做 EL 檢測，確認微裂紋。', 'Consider EL testing of modules around the impact point to confirm microcracks.'),
      text('建議量測受影響串列的絕緣電阻與開路電壓。', 'Consider measuring insulation resistance and open-circuit voltage of affected strings.'),
    ],
    lossControl: [
      text('建議檢視攔污浮球線的完整性與迎風側配置。', 'Consider reviewing the debris boom condition and its windward layout.'),
      text('建議備妥浮筒與模組備品，縮短修復工期。', 'Consider holding spare floats and modules to shorten restoration.'),
    ],
    attribution: ATTRIBUTION,
  },
  typhoon: {
    title: text('颱風吹飛', 'Typhoon uplift'),
    surveyChecklist: [
      text('建議逐一查核繫纜、錨塊、岸錨與浮台連接銷。', 'Consider checking every mooring line, seabed anchor, shore anchor, and coupler pin.'),
      text('建議將壓損模組與翻覆但外觀完好的模組分開列冊，後者以 EL 與絕緣檢測判定。', 'Consider listing crushed modules separately from overturned but intact-looking ones, and judging the latter by EL and insulation tests.'),
      text('建議保存風速紀錄與事故前最近一次繫泊巡檢資料。', 'Consider retaining wind records and the latest pre-event mooring inspection.'),
    ],
    lossControl: [
      text('建議依當地設計風速複核繫泊系統與安全係數。', 'Consider re-verifying the mooring design and safety factors against local design wind speed.'),
      text('建議建立颱風前後的巡檢與張力量測程序。', 'Consider pre-storm and post-storm inspection and tension measurement routines.'),
    ],
    attribution: ATTRIBUTION,
  },
  partialSinking: {
    title: text('浮台局部下沉', 'Partial sinking'),
    surveyChecklist: [
      text('建議先穩定浮台並隔離浸水迴路，再安排潛水或水下影像勘查。', 'Consider stabilizing the platform and isolating wet circuits before diving or underwater imaging.'),
      text('建議分別記錄浸水、疑似受損與確認受損的模組及接頭。', 'Consider recording submerged, suspected, and confirmed damaged modules and connectors separately.'),
      text('建議查核浮筒破孔、連接銷、支架軌道與鄰座變形。', 'Consider checking the float puncture, coupler pins, racking rails, and neighboring deformation.'),
    ],
    lossControl: [
      text('建議定期抽查浮筒氣密與吃水標記。', 'Consider periodic float integrity checks and draft mark readings.'),
      text('建議評估傾角或水位感測告警，及早發現浮力失衡。', 'Consider tilt or draft sensors with alerts to detect buoyancy imbalance early.'),
    ],
    attribution: ATTRIBUTION,
  },
  waterIngress: {
    title: text('進水與絕緣故障', 'Water ingress and insulation fault'),
    surveyChecklist: [
      text('建議匯出絕緣電阻趨勢與保護動作紀錄，比對發生時間。', 'Consider exporting the insulation resistance trend and protection logs to establish timing.'),
      text('建議分段量測絕緣電阻，定位進水的接頭、電纜或匯流箱。', 'Consider sectional insulation testing to locate the wet connector, cable, or combiner.'),
      text('建議外觀完好的模組先列為不可用或待檢，避免直接認列實體全損。', 'Consider treating intact-looking modules as unavailable or pending tests rather than as physical total loss.'),
    ],
    lossControl: [
      text('建議查核防水接頭鎖固、密封件老化與匯流箱防護等級。', 'Consider checking gland tightness, seal ageing, and combiner enclosure ingress protection.'),
      text('建議建立絕緣電阻趨勢監控，門檻依設備規格與現場條件設定。', 'Consider trending insulation resistance, with thresholds set from equipment specifications and site conditions.'),
    ],
    attribution: ATTRIBUTION,
  },
};
