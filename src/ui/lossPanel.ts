import { INSULATION_SCENARIO, SITE_RATINGS } from '../sim/config';
import type { SimulationSnapshot } from '../sim/engine';
import { buildCsvExport, buildExecutiveSummary, buildJsonExport } from '../sim/exporters';
import {
  calculateLossAssessment, createDefaultLossInputs, sanitizeLossInputs, type LossInputs,
} from '../sim/lossCalculator';
import { SURVEY_GUIDANCE } from '../sim/surveyGuidance';
import type { AssetGroup, IncidentType } from '../sim/types';
import { translate, type CopyKey, type Language } from './i18n';

const money = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });

function byId<T extends Element = HTMLElement>(id: string): T {
  return document.getElementById(id) as unknown as T;
}
function write(id: string, value: string): void {
  const node = byId(id);
  if (node.textContent !== value) node.textContent = value;
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const previous = document.activeElement as HTMLElement | null;
    const area = document.createElement('textarea');
    area.value = value;
    area.readOnly = true;
    area.className = 'copy-buffer';
    document.body.append(area);
    area.select();
    area.setSelectionRange(0, value.length);
    let copied = false;
    try { copied = document.execCommand('copy'); } catch { copied = false; }
    area.remove();
    previous?.focus();
    return copied;
  }
}

function download(name: string, mime: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 四維分類、絕緣遙測、進階試算、匯出與勘查指引。 */
export function createLossPanel(getLanguage: () => Language) {
  const fields = [...document.querySelectorAll<HTMLInputElement>('[data-input]')];
  const edited = new Set<keyof LossInputs>();
  let snapshot: SimulationSnapshot | undefined;
  let inputs: LossInputs | undefined;
  let guidanceSignature = '';
  let statusKey: CopyKey | undefined;
  let statusTimer = 0;

  const keyOf = (field: HTMLInputElement) => field.dataset.input as keyof LossInputs;

  function showAssessment(lang: Language): void {
    if (!inputs) return;
    const result = calculateLossAssessment(inputs);
    const twd = (value: number) => `TWD ${money.format(value)}`;
    write('gross-pd', twd(result.grossPdTwd));
    write('net-pd', twd(result.netPdTwd));
    write('pending-exposure', twd(result.pendingInspectionExposureTwd));
    write('billable-days', `${Number(result.billableBiDays.toFixed(2))} ${translate('days', lang)}`);
    write('gross-bi', twd(result.grossBiTwd));
    write('net-bi', twd(result.netBiTwd));
    write('total-net', twd(result.totalNetTwd));
    write('sync-state', edited.size ? `${translate('edited', lang)}: ${edited.size}` : translate('synced', lang));
  }

  /** 僅覆寫使用者未手動修改的欄位。 */
  function syncInputs(lang: Language): void {
    if (!snapshot) return;
    const defaults = createDefaultLossInputs(snapshot);
    const next = { ...defaults };
    for (const field of fields) {
      const key = keyOf(field);
      if (edited.has(key)) next[key] = inputs![key];
      else {
        const value = String(Number(defaults[key].toFixed(4)));
        if (field.value !== value) field.value = value;
      }
      field.dataset.edited = String(edited.has(key));
    }
    inputs = next;
    showAssessment(lang);
  }

  function showDimensions(lang: Language): void {
    const { loss } = snapshot!;
    const zh = lang === 'zh';
    const group = (assets: AssetGroup) => zh
      ? `模組 ${assets.moduleCount} 片\n浮台 ${assets.unitCount} 座 · 設備 ${assets.equipmentIds.length} 件`
      : `Modules ${assets.moduleCount}\nPlatforms ${assets.unitCount} · Other ${assets.equipmentIds.length}`;
    write('dim-confirmed', group(loss.confirmedPhysicalDamage));
    write('dim-suspected', group(loss.suspectedDamage));
    write('dim-exposed', zh ? `模組 ${loss.incidentExposed.moduleCount} 片` : `Modules ${loss.incidentExposed.moduleCount}`);
    const outage = loss.electricallyUnavailable;
    write('dim-unavailable', `DC ${outage.dcKwp.toFixed(1)} / ${SITE_RATINGS.dcKwp} kWp\nAC ${outage.acKw.toFixed(1)} / ${SITE_RATINGS.acKw} kW`);
  }

  function showTelemetry(active: IncidentType, lang: Language): void {
    const telemetry = snapshot!.insulationTelemetry;
    const section = byId('riso');
    section.hidden = active !== 'waterIngress' && !telemetry.affectedComponentId;
    if (section.hidden) return;
    const value = telemetry.currentRisoMohm;
    const state: CopyKey = value <= telemetry.thresholdMohm ? 'risoFault' : telemetry.alertActive ? 'risoWarning' : 'risoNormal';
    section.dataset.state = state;
    const reading = value >= 1 ? `${value.toFixed(2)} MΩ` : `${money.format(value * 1000)} kΩ`;
    write('riso-value', `RISO ${reading}`);
    write('riso-state', translate(state, lang));
    write('riso-threshold', `${INSULATION_SCENARIO.thresholdLabel.zh} / ${INSULATION_SCENARIO.thresholdLabel.en}: ${telemetry.thresholdMohm} MΩ${
      telemetry.affectedComponentId ? ` · ${telemetry.affectedComponentId}` : ''}`);
    // 對數尺度涵蓋 0.03 至 80 MΩ。
    const low = Math.log10(0.03), span = Math.log10(80) - low;
    const y = (mohm: number) => (46 - 44 * Math.min(1, Math.max(0, (Math.log10(mohm) - low) / span))).toFixed(1);
    const trend = telemetry.trend;
    const last = Math.max(1, trend.length - 1);
    byId<SVGPolylineElement>('riso-line').setAttribute('points',
      trend.map((sample, i) => `${(200 * i / last).toFixed(1)},${y(sample.risoMohm)}`).join(' '));
    const limit = byId<SVGLineElement>('riso-limit');
    limit.setAttribute('y1', y(telemetry.thresholdMohm));
    limit.setAttribute('y2', y(telemetry.thresholdMohm));
    byId('riso-chart').setAttribute('aria-label', `${translate('risoTrend', lang)}: ${reading}`);
  }

  function showGuidance(active: IncidentType, lang: Language): void {
    const signature = `${active}:${lang}`;
    if (signature === guidanceSignature) return;
    guidanceSignature = signature;
    const guidance = SURVEY_GUIDANCE[active];
    write('guidance-title', guidance.title[lang]);
    for (const [id, items] of [['survey-checklist', guidance.surveyChecklist], ['loss-control', guidance.lossControl]] as const) {
      byId(id).replaceChildren(...items.map(item => {
        const row = document.createElement('li');
        row.textContent = item[lang];
        return row;
      }));
    }
  }

  function setStatus(key: CopyKey): void {
    statusKey = key;
    write('export-status', translate(key, getLanguage()));
    clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => {
      statusKey = undefined;
      write('export-status', '');
    }, 4000);
  }

  for (const field of fields) {
    field.addEventListener('input', () => {
      const key = keyOf(field);
      edited.add(key);
      inputs![key] = field.value === '' ? 0 : Number(field.value);
      field.dataset.edited = 'true';
      showAssessment(getLanguage());
    });
    // 離開欄位時寫回實際採用值（負值歸零、超過上限則限縮）。
    field.addEventListener('change', () => {
      const key = keyOf(field);
      inputs![key] = sanitizeLossInputs(inputs!)[key];
      field.value = String(inputs![key]);
      showAssessment(getLanguage());
    });
  }
  byId('sync-sim').addEventListener('click', () => {
    edited.clear();
    syncInputs(getLanguage());
  });

  const current = () => ({ state: snapshot!, assumptions: inputs!, result: calculateLossAssessment(inputs!) });
  for (const lang of ['zh', 'en'] as const) {
    byId(`copy-${lang}`).addEventListener('click', async () => {
      const { state, assumptions, result } = current();
      setStatus(await copyText(buildExecutiveSummary(state, assumptions, result, lang)) ? 'copied' : 'copyFailed');
    });
  }
  byId('export-json').addEventListener('click', () => {
    const { state, assumptions, result } = current();
    download('float-risk-loss.json', 'application/json', buildJsonExport(state, assumptions, result));
    setStatus('downloaded');
  });
  byId('export-csv').addEventListener('click', () => {
    const { state, assumptions, result } = current();
    download('float-risk-loss.csv', 'text/csv;charset=utf-8', buildCsvExport(state, assumptions, result, getLanguage()));
    setStatus('downloaded');
  });

  return {
    update(next: SimulationSnapshot, active: IncidentType, lang: Language): void {
      snapshot = next;
      syncInputs(lang);
      showDimensions(lang);
      showTelemetry(active, lang);
      showGuidance(active, lang);
      if (statusKey) write('export-status', translate(statusKey, lang));
    },
    reset(): void {
      edited.clear();
      syncInputs(getLanguage());
    },
  };
}
