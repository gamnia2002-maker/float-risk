import { DEFAULT_SEED, SITE_RATINGS } from '../sim/config';
import type { SimulationSnapshot } from '../sim/engine';
import type { IncidentType, Vec3 } from '../sim/types';
import { createLossPanel } from './lossPanel';
import type { CameraPreset } from '../render/sceneManager';
import { translate, type CopyKey, type Language } from './i18n';

export type Incident = IncidentType;
const WIND_DEFAULTS: Record<Incident, number> = { fire: 6, impact: 0, typhoon: 52, partialSinking: 0, waterIngress: 0 };
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
const decimal = (value: number) => value.toFixed(1);

interface Actions {
  setXray: (enabled: boolean) => void;
  setDiagnostics: (enabled: boolean) => void;
  setCameraPreset: (preset: CameraPreset) => void;
  onPause: () => void;
  onReplay: () => void;
  onReset: () => void;
}

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function text(id: string, value: string): void {
  const node = element(id);
  if (node.textContent !== value) node.textContent = value;
}

function valueWithLoss(id: string, label: string, magnitude: number): void {
  text(id, label);
  element(id).dataset.loss = String(magnitude > 0);
}

export function createHud(actions: Actions) {
  const translations = document.querySelectorAll<HTMLElement>('[data-t]');
  const groups = document.querySelectorAll<HTMLElement>('[data-label]');
  const languages = document.querySelectorAll<HTMLButtonElement>('[data-lang]');
  const incidents = document.querySelectorAll<HTMLButtonElement>('[data-incident]');
  const cameras = document.querySelectorAll<HTMLButtonElement>('[data-camera]');
  const seedInput = element<HTMLInputElement>('seed');
  const wind = element<HTMLInputElement>('wind');
  const xrayButton = element<HTMLButtonElement>('xray');
  const panelToggle = element<HTMLButtonElement>('panel-toggle');
  const panelClose = element<HTMLButtonElement>('panel-close');
  const claims = element('claims');
  const eventList = element('event-log');
  const pdList = element('pd-breakdown');
  const viewport = document.querySelector<HTMLElement>('.viewport')!;
  const dcProgress = element<HTMLProgressElement>('dc-progress');
  const acProgress = element<HTMLProgressElement>('ac-progress');
  const windByIncident = { ...WIND_DEFAULTS };
  let lang: Language = 'zh';
  let incident: Incident = 'fire';
  let xray = false;
  let diagnostics = false;
  const diagnosticsButton = element<HTMLButtonElement>('diagnostics');
  const lossPanel = createLossPanel(() => lang);
  /** 指引顯示的事故：最近一次點選的按鈕或最近一次觸發者。 */
  let focus: Incident | undefined;
  let focusedEventIncident = 0;
  let panelOpen = false;
  let latestSnapshot: SimulationSnapshot | undefined;
  let target: { point: Vec3; id?: string } | undefined;
  let pdSignature = '';
  let eventCount = 0;
  let eventSource: SimulationSnapshot['causalEvents'][number] | undefined;

  function setLang(value: Language): void {
    lang = value;
    document.documentElement.lang = lang === 'zh' ? 'zh-Hant-TW' : 'en';
    document.title = `FLOAT RISK | ${translate('subtitle', lang)}`;
    for (const node of translations) node.textContent = translate(node.dataset.t as CopyKey, lang);
    for (const node of groups) node.setAttribute('aria-label', translate(node.dataset.label as CopyKey, lang));
    element('site').setAttribute('aria-label', translate('canvas', lang));
    for (const button of languages) button.setAttribute('aria-pressed', String(button.dataset.lang === lang));
    invalidateLog();
    pdSignature = '';
    if (latestSnapshot) update(latestSnapshot);
    updateTarget();
  }
  function setDiagnostics(enabled: boolean): void {
    diagnostics = enabled;
    diagnosticsButton.setAttribute('aria-pressed', String(enabled));
    element('diag-key').hidden = !enabled;
  }
  function setMobilePanelOpen(enabled: boolean): void {
    panelOpen = enabled;
    claims.dataset.open = String(enabled);
    panelToggle.setAttribute('aria-expanded', String(enabled));
  }
  function setXray(enabled: boolean): void {
    xray = enabled;
    xrayButton.setAttribute('aria-pressed', String(enabled));
    element('tension-key').hidden = !enabled;
  }
  function setCameraPreset(preset: CameraPreset): void {
    for (const button of cameras) button.setAttribute('aria-pressed', String(button.dataset.camera === preset));
  }
  function updateTarget(): void {
    const node = element('last-target');
    node.hidden = !target;
    if (!target) return;
    const { point, id } = target;
    node.textContent = id ?? `${translate('water', lang)} · X ${decimal(point.x)} · Z ${decimal(point.z)} m`;
  }
  function invalidateLog(): void {
    eventList.replaceChildren();
    eventCount = 0;
    eventSource = undefined;
  }

  function update(snapshot: SimulationSnapshot): void {
    latestSnapshot = snapshot;
    const { loss, causalEvents, paused, activeIncidentIds, time } = snapshot;
    const status = paused ? 'paused' : activeIncidentIds.length || snapshot.effects.length ? 'running'
      : causalEvents.length ? 'complete' : 'standby';
    viewport.dataset.status = status;
    text('status', translate(status, lang));
    const lastEvent = causalEvents.at(-1);
    const lastId = lastEvent?.incidentId ?? 0;
    if (lastId !== focusedEventIncident) {
      focusedEventIncident = lastId;
      focus = lastEvent && Object.hasOwn(WIND_DEFAULTS, lastEvent.incidentType)
        ? lastEvent.incidentType as Incident : undefined;
    }
    const active = focus ?? incident;
    text('prevention-note', translate(`${active}Focus`, lang));
    lossPanel.update(snapshot, active, lang);
    text('diag-summary', `${translate('panels', lang)} ${loss.physicallyDamagedPanels} · ${translate('unavailable', lang)} ${decimal(loss.unavailableAcKw)} kW`);
    const tenths = Math.floor(time * 10 + 1e-6);
    const minutes = String(Math.floor(tenths / 600)).padStart(2, '0');
    const seconds = decimal((tenths % 600) / 10).padStart(4, '0');
    text('sim-time', `${minutes}:${seconds}`);
    text('pause-text', translate(paused ? 'resume' : 'pause', lang));
    element('pause').dataset.paused = String(paused);
    valueWithLoss('damaged-units', String(loss.physicallyDamagedUnits), loss.physicallyDamagedUnits);
    valueWithLoss('damaged-panels', String(loss.physicallyDamagedPanels), loss.physicallyDamagedPanels);
    valueWithLoss('dc-loss', `${decimal(loss.unavailableDcKwp)} / ${decimal(SITE_RATINGS.dcKwp)} kWp`, loss.unavailableDcKwp);
    valueWithLoss('ac-loss', `${decimal(loss.unavailableAcKw)} / ${decimal(SITE_RATINGS.acKw)} kW`, loss.unavailableAcKw);
    text('dc-percent', `${decimal(100 * loss.unavailableDcKwp / SITE_RATINGS.dcKwp)}%`);
    text('ac-percent', `${decimal(100 * loss.unavailableAcKw / SITE_RATINGS.acKw)}%`);
    dcProgress.max = SITE_RATINGS.dcKwp;
    dcProgress.value = loss.unavailableDcKwp;
    acProgress.max = SITE_RATINGS.acKw;
    acProgress.value = loss.unavailableAcKw;
    valueWithLoss('pd-loss', number.format(loss.propertyDamageTwd), loss.propertyDamageTwd);
    valueWithLoss('bi-loss', number.format(loss.biEstimate), loss.biEstimate);
    text('bi-basis', `${translate('biBasis', lang)} · ${loss.estimatedRepairDays} ${translate('days', lang)}`);
    text('pd-count', `(${loss.pdBreakdown.length})`);
    const signature = loss.pdBreakdown.map(item => `${item.componentId}:${item.severity}:${item.amountTwd}`).join('|') || 'empty';
    if (signature !== pdSignature) {
      pdSignature = signature;
      const rows = document.createDocumentFragment();
      for (const item of loss.pdBreakdown) {
        const row = document.createElement('li');
        const asset = document.createElement('span');
        const cost = document.createElement('span');
        asset.textContent = `${item.componentId} · ${translate(item.severity, lang)}`;
        cost.textContent = `TWD ${number.format(item.amountTwd)}`;
        row.append(asset, cost);
        rows.append(row);
      }
      if (loss.pdBreakdown.length === 0) {
        const empty = document.createElement('li');
        empty.textContent = translate('emptyPd', lang);
        rows.append(empty);
      }
      pdList.replaceChildren(rows);
    }
    if (causalEvents.length < eventCount || (eventSource && causalEvents[0]?.id === eventSource.id
      && causalEvents[0].code !== eventSource.code)) invalidateLog();
    text('event-count', String(causalEvents.length));
    element('empty-log').hidden = causalEvents.length > 0;
    for (let i = eventCount; i < causalEvents.length; i++) {
      const event = causalEvents[i];
      const row = document.createElement('li');
      row.dataset.eventId = String(event.id);
      const time = document.createElement('time');
      time.dateTime = `PT${decimal(event.time)}S`;
      time.textContent = `${decimal(event.time)}s`;
      const details = document.createElement('span');
      details.textContent = event[lang];
      if (event.componentIds.length) {
        const components = document.createElement('small');
        components.textContent = event.componentIds.join(' · ');
        details.append(components);
      }
      row.append(time, details);
      eventList.prepend(row);
    }
    eventCount = causalEvents.length;
    eventSource = causalEvents[0];
  }

  function getSeed(): number {
    const value = seedInput.valueAsNumber;
    return Number.isFinite(value) ? Math.min(0xffffffff, Math.max(0, Math.trunc(value))) : DEFAULT_SEED;
  }
  seedInput.addEventListener('change', () => { seedInput.value = String(getSeed()); });
  wind.addEventListener('input', () => {
    windByIncident[incident] = wind.valueAsNumber;
    text('wind-value', `${wind.value} m/s`);
  });
  for (const button of languages) button.addEventListener('click', () => setLang(button.dataset.lang as Language));
  for (const button of cameras) button.addEventListener('click', () => actions.setCameraPreset(button.dataset.camera as CameraPreset));
  for (const button of incidents) {
    button.addEventListener('click', () => {
      incident = button.dataset.incident as Incident;
      focus = incident;
      wind.value = String(windByIncident[incident]);
      text('wind-value', `${wind.value} m/s`);
      if (latestSnapshot) update(latestSnapshot);
      for (const option of incidents) option.setAttribute('aria-pressed', String(button === option));
    });
  }
  xrayButton.addEventListener('click', () => actions.setXray(!xray));
  diagnosticsButton.addEventListener('click', () => actions.setDiagnostics(!diagnostics));
  panelToggle.addEventListener('click', () => {
    setMobilePanelOpen(!panelOpen);
    if (panelOpen) panelClose.focus();
  });
  panelClose.addEventListener('click', () => {
    setMobilePanelOpen(false);
    panelToggle.focus();
  });
  claims.addEventListener('keydown', event => {
    if (event.key === 'Escape' && panelOpen) {
      setMobilePanelOpen(false);
      panelToggle.focus();
    }
  });
  element('pause').addEventListener('click', actions.onPause);
  element('replay').addEventListener('click', actions.onReplay);
  element('reset').addEventListener('click', actions.onReset);
  setLang('zh');

  return {
    setLang, setXray, setDiagnostics, setMobilePanelOpen, resetAssessment: lossPanel.reset, setCameraPreset, update, invalidateLog, getSeed,
    showTarget(point?: Vec3, id?: string) { target = point ? { point: { ...point }, id } : undefined; updateTarget(); },
    getIncident: () => incident,
    getWind: () => wind.valueAsNumber,
  };
}
