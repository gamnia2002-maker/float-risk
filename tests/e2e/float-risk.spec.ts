import { expect, test, type Page, type TestInfo } from '@playwright/test';

const INCIDENTS = ['fire', 'impact', 'typhoon', 'partialSinking', 'waterIngress'] as const;

async function open(page: Page): Promise<void> {
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.__FLOAT_RISK__?.getMetrics().drawCalls ?? 0)).toBeGreaterThan(0);
}

async function openPanel(page: Page, info: TestInfo): Promise<void> {
  if (info.project.name !== 'desktop-1440') await page.locator('#panel-toggle').click();
}

/** 觸發事故、推進至結束並暫停，讓畫面數值固定。 */
async function run(page: Page, type: string, id: string, seconds = 16): Promise<void> {
  await page.evaluate(([incident, target, duration]) => {
    const app = window.__FLOAT_RISK__;
    app.triggerAt(incident as string, target as string, { seed: 17 });
    app.stepSim(duration as number);
    app.engine.pause();
  }, [type, id, seconds] as const);
}

const snapshotLoss = (page: Page) => page.evaluate(() => window.__FLOAT_RISK__.engine.getSnapshot().loss);
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

/** 回傳畫面上彼此重疊的控制項；捲動面板內的內容另行檢查。 */
const overlaps = (page: Page, selector: string) => page.evaluate(query => {
  const nodes = [...document.querySelectorAll<HTMLElement>(query)]
    .filter(node => node.checkVisibility())
    .map(node => ({ name: node.id || node.className || node.textContent!.trim(), box: node.getBoundingClientRect() }));
  const hits: string[] = [];
  nodes.forEach((a, i) => nodes.slice(i + 1).forEach(b => {
    const x = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
    const y = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
    if (x > 1 && y > 1) hits.push(`${a.name} / ${b.name}`);
  }));
  return hits;
}, selector);

test('selects and triggers all five incidents with matching guidance', async ({ page }, info) => {
  await open(page);
  for (const type of INCIDENTS) {
    const button = page.locator(`[data-incident="${type}"]`);
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-incident][aria-pressed="true"]')).toHaveCount(1);
    await page.evaluate(incident => {
      const app = window.__FLOAT_RISK__;
      app.reset();
      app.triggerAt(incident, 'MOD-U06-08', { seed: 17 });
      app.stepSim(1);
    }, type);
    expect(await page.evaluate(() => window.__FLOAT_RISK__.engine.getSnapshot().causalEvents[0]?.incidentType)).toBe(type);
  }
  await openPanel(page, info);
  for (const [index, type] of INCIDENTS.entries()) {
    if (info.project.name !== 'desktop-1440') await page.locator('#panel-close').click();
    await page.locator(`[data-incident="${type}"]`).click();
    await openPanel(page, info);
    await expect(page.locator('#guidance-title')).toHaveText(
      ['火災', '硬物撞擊', '颱風吹飛', '局部沉沒', '進水與絕緣故障'][index]);
    await expect(page.locator('#survey-checklist li')).toHaveCount(3);
    await expect(page.locator('#loss-control li')).toHaveCount(2);
    await expect(page.locator('.prevention-section')).toContainText('Gary Chen');
  }
});

test('partial sinking tilts a platform and reports the four loss dimensions', async ({ page }, info) => {
  await open(page);
  await run(page, 'partialSinking', 'U06');
  await openPanel(page, info);
  const unit = await page.evaluate(() =>
    window.__FLOAT_RISK__.engine.getSnapshot().components.find(item => item.id === 'U06')!.transform);
  expect(unit.sinkY).toBeGreaterThan(0.2);
  expect(Math.abs(unit.tiltX) + Math.abs(unit.tiltZ)).toBeGreaterThan(0.05);
  const loss = await snapshotLoss(page);
  await expect(page.locator('#dim-confirmed')).toContainText(`模組 ${loss.confirmedPhysicalDamage.moduleCount} 片`);
  await expect(page.locator('#dim-suspected')).toContainText(`模組 ${loss.suspectedDamage.moduleCount} 片`);
  await expect(page.locator('#dim-exposed')).toContainText(`模組 ${loss.incidentExposed.moduleCount} 片`);
  await expect(page.locator('#dim-unavailable')).toContainText(`AC ${loss.electricallyUnavailable.acKw.toFixed(1)}`);
  expect(loss.incidentExposed.moduleCount).toBeGreaterThan(0);
});

test('water ingress causes an outage with zero damaged panels and shows RISO telemetry', async ({ page }, info) => {
  await open(page);
  await run(page, 'waterIngress', 'CB-01');
  await openPanel(page, info);
  const loss = await snapshotLoss(page);
  expect(loss.electricallyUnavailable.acKw).toBeGreaterThan(0);
  expect(loss.electricallyUnavailable.moduleCount).toBeGreaterThan(0);
  expect(loss.confirmedPhysicalDamage.moduleCount).toBe(0);
  await expect(page.locator('#damaged-panels')).toHaveText('0');
  await expect(page.locator('#riso')).toHaveAttribute('data-state', 'risoFault');
  await expect(page.locator('#riso-value')).toContainText('kΩ');
  await expect(page.locator('#riso-threshold')).toContainText('情境模擬門檻 / Scenario simulation threshold');
  await expect(page.locator('#riso-line')).toHaveAttribute('points', /\d+\.\d,\d+\.\d /);
});

test('toggles the electrical diagnostic view within render budgets', async ({ page }) => {
  await open(page);
  await run(page, 'waterIngress', 'CB-01');
  const toggle = page.locator('#diagnostics');
  await page.locator('#xray').click();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#xray')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#diag-key')).toBeVisible();
  await expect(page.locator('#diag-summary')).toContainText('實體受損板片 0');
  const statuses = await page.evaluate(() => window.__FLOAT_RISK__.engine.getSnapshot().components
    .map(item => item.electricalState.diagnosticStatus));
  expect(statuses).toContain('faulted');
  expect(statuses).toContain('isolated');
  await expect.poll(() => page.evaluate(() => window.__FLOAT_RISK__.getMetrics().drawCalls)).toBeLessThan(45);
  expect(await page.evaluate(() => window.__FLOAT_RISK__.getMetrics().triangles)).toBeLessThan(150_000);
  await page.locator('#xray').click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#diag-key')).toBeHidden();
});

test('recalculates edited PD and BI assumptions and clamps at zero', async ({ page }, info) => {
  await open(page);
  await openPanel(page, info);
  await page.locator('#assessment summary').click();
  await expect(page.locator('#assessment-disclaimer')).toContainText('不代表實際保險賠款');
  await expect(page.locator('#assessment-disclaimer')).toContainText('do not represent actual insurance indemnity');
  const values = {
    replacementModuleCount: 10, unitModuleCostTwd: 6500, otherEquipmentRepairTwd: 100000,
    inspectionSurveyCostTwd: 35000, pdDeductibleTwd: 50000, unavailableAcKw: 100, repairDays: 10,
    dailyPeakSunHours: 4, performanceRatio: 0.8, tariffTwdPerKwh: 5, biWaitingPeriodDays: 3,
  };
  for (const [key, value] of Object.entries(values)) await page.locator(`[data-input="${key}"]`).fill(String(value));
  await expect(page.locator('#gross-pd')).toHaveText('TWD 200,000');
  await expect(page.locator('#net-pd')).toHaveText('TWD 150,000');
  await expect(page.locator('#gross-bi')).toHaveText('TWD 16,000');
  await expect(page.locator('#net-bi')).toHaveText('TWD 11,200');
  await page.locator('[data-input="pdDeductibleTwd"]').fill('999999');
  await page.locator('[data-input="biWaitingPeriodDays"]').fill('11');
  await expect(page.locator('#net-pd')).toHaveText('TWD 0');
  await expect(page.locator('#net-bi')).toHaveText('TWD 0');
  const deductible = page.locator('[data-input="pdDeductibleTwd"]');
  await deductible.fill('-5');
  await deductible.blur();
  await expect(deductible).toHaveValue('0');
  await run(page, 'fire', 'MOD-U06-08');
  await expect(page.locator('[data-input="replacementModuleCount"]')).toHaveValue('10');
  await page.locator('#sync-sim').click();
  const loss = await snapshotLoss(page);
  await expect(page.locator('[data-input="replacementModuleCount"]'))
    .toHaveValue(String(loss.confirmedPhysicalDamage.moduleCount));
});

test('copies both summaries and downloads JSON and CSV exports', async ({ page }, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (value: string) => { document.documentElement.dataset.copied = value; } },
    });
  });
  await open(page);
  await run(page, 'impact', 'MOD-U06-08');
  await openPanel(page, info);
  for (const [lang, title] of [['zh', '事故與損失摘要'], ['en', 'Incident and Loss Summary']]) {
    await page.locator(`#copy-${lang}`).click();
    await expect(page.locator('#export-status')).toHaveText('已複製摘要');
    const copied = await page.evaluate(() => document.documentElement.dataset.copied);
    expect(copied).toContain(title);
    expect(copied).toContain('Gary Chen');
    expect(copied).not.toContain(String.fromCharCode(8212));
  }
  const save = async (selector: string) => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
    const stream = await file.createReadStream();
    const chunks: Uint8Array[] = [];
    for await (const chunk of stream) chunks.push(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
    const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) { merged.set(c, offset); offset += c.byteLength; }
    return { name: file.suggestedFilename(), body: new TextDecoder('utf-8', { ignoreBOM: true }).decode(merged) };
  };
  const json = await save('#export-json');
  expect(json.name).toBe('float-risk-loss.json');
  const data = JSON.parse(json.body);
  expect(data.incidentState.incidents[0].type).toBe('impact');
  expect(data.causalTimeline.length).toBeGreaterThan(0);
  expect(data.classification.confirmedPhysicalDamage.moduleCount).toBeGreaterThan(0);
  expect(data.assumptions.unitModuleCostTwd).toBeGreaterThan(0);
  const csv = await save('#export-csv');
  expect(csv.name).toBe('float-risk-loss.csv');
  expect(csv.body.charCodeAt(0)).toBe(0xfeff);
  expect(csv.body).toContain('PD 淨額');
  expect(csv.body).toContain('BI 淨額');
});

test('keeps both languages free of overflow, overlap, errors, and external requests', async ({ page, baseURL }, info) => {
  const problems: string[] = [];
  const origin = new URL(baseURL!).origin;
  page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
  page.on('pageerror', error => problems.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== origin) problems.push(url.href);
  });
  await open(page);
  await run(page, 'waterIngress', 'CB-01');
  await page.locator('#diagnostics').click();
  const controls = '.header-actions > *, .view-title, .presets, .diag-key, .view-hint, .last-target, .incident-options button, .wind-control, .seed-control, .playback button';
  for (const name of ['English', '中文']) {
    await page.getByRole('button', { name }).click();
    expect(await overflow(page)).toBe(0);
    expect(await overlaps(page, controls)).toEqual([]);
    await openPanel(page, info);
    const assessment = page.locator('#assessment');
    if (await assessment.getAttribute('open') === null) await assessment.locator('summary').click();
    expect(await overflow(page)).toBe(0);
    expect(await page.locator('.claims-scroll').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    expect(await overlaps(page, '.sync-row > *, .fields input, .export-actions button')).toEqual([]);
    expect(await page.locator('body').innerText()).not.toContain(String.fromCharCode(8212));
    if (info.project.name !== 'desktop-1440') await page.locator('#panel-close').click();
  }
  expect(problems).toEqual([]);
});

test('loads a local WebGL scene within its budgets and fits the viewport', async ({ page, baseURL }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const externalRequests: string[] = [];
  const localOrigin = new URL(baseURL!).origin;
  page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== localOrigin) externalRequests.push(url.href);
  });
  await page.goto('/');
  await expect(page.locator('#site')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__FLOAT_RISK__?.getMetrics().fps ?? 0)).toBeGreaterThan(0);
  const result = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#site')!;
    return {
      metrics: window.__FLOAT_RISK__.getMetrics(),
      width: canvas.width, height: canvas.height,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      connected: Boolean(canvas.getContext('webgl2')),
    };
  });
  expect(result.connected).toBe(true);
  expect(result.width).toBeGreaterThan(100);
  expect(result.height).toBeGreaterThan(100);
  expect(result.metrics.drawCalls).toBeGreaterThan(0);
  expect(result.metrics.drawCalls).toBeLessThan(100);
  expect(result.metrics.triangles).toBeGreaterThan(0);
  expect(result.metrics.triangles).toBeLessThan(150_000);
  expect(result.metrics.dpr).toBeLessThanOrEqual((page.viewportSize()?.width ?? 0) <= 760 ? 1.5 : 2);
  expect(result.overflow).toBe(0);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(externalRequests).toEqual([]);
});

test('ignores an orbit drag and raycasts a click or tap into the scene', async ({ page }, info) => {
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.__FLOAT_RISK__?.getMetrics().drawCalls ?? 0)).toBeGreaterThan(0);
  await page.locator('[data-incident="impact"]').click();
  const canvas = page.locator('#site');
  const box = (await canvas.boundingBox())!;
  const x = box.x + box.width * 0.5;
  const y = box.y + box.height * 0.56;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 36, y + 12, { steps: 6 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.__FLOAT_RISK__.engine.getSnapshot().causalEvents.length)).toBe(0);
  if (info.project.name === 'desktop-1440') await page.mouse.click(x, y);
  else await page.touchscreen.tap(x, y);
  await expect(page.locator('#last-target')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__FLOAT_RISK__.engine.getSnapshot().causalEvents[0]?.code))
    .toBe('impactContact');
  if (info.project.name !== 'desktop-1440') await page.locator('#panel-toggle').click();
  await expect(page.locator('#damaged-panels')).not.toHaveText('0');
  await expect(page.locator('#event-log li').first()).toBeVisible();
});

for (const incident of ['fire', 'impact', 'typhoon'] as const) {
  test(`${incident} updates claims without double counting assets or capacity`, async ({ page }, info) => {
    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__FLOAT_RISK__));
    if (info.project.name !== 'desktop-1440') await page.locator('#panel-toggle').click();
    const outcome = await page.evaluate(type => {
      const app = window.__FLOAT_RISK__;
      const id = type === 'typhoon' ? 'U06' : 'MOD-U06-08';
      const step = type === 'typhoon' ? 15 : type === 'fire' ? 16 : 0.2;
      app.triggerAt(type, id, { seed: 17, windSpeed: type === 'typhoon' ? 58 : 6 });
      app.stepSim(step);
      app.triggerAt(type, id, { seed: 17, windSpeed: type === 'typhoon' ? 58 : 6 });
      app.stepSim(step);
      app.engine.pause();
      const { loss, causalEvents, components } = app.engine.getSnapshot();
      const sum = (kind: 'module' | 'inverter', field: 'availableDcKwp' | 'availableAcKw') =>
        components.filter(component => component.kind === kind)
          .reduce((total, component) => total + component.electricalState[field], 0);
      return {
        loss,
        events: causalEvents.map(event => event.id),
        codes: causalEvents.map(event => event.code),
        uniquePd: new Set(loss.pdBreakdown.map(item => item.componentId)).size,
        propertySum: loss.pdBreakdown.reduce((total, item) => total + item.amountTwd, 0),
        offlineDc: 230.4 - sum('module', 'availableDcKwp'),
        offlineAc: 200 - sum('inverter', 'availableAcKw'),
        damagedModules: components.filter(component => component.kind === 'module'
          && component.physicalState.severity !== 'intact').length,
        damagedUnits: components.filter(component => component.kind === 'unit'
          && component.physicalState.severity !== 'intact').length,
      };
    }, incident);
    const { loss } = outcome;
    expect(outcome.codes).toContain({ fire: 'ignition', impact: 'impactContact', typhoon: 'trunkSnap' }[incident]);
    expect(outcome.uniquePd).toBe(loss.pdBreakdown.length);
    expect(outcome.propertySum).toBe(loss.propertyDamageTwd);
    expect(loss.propertyDamageTwd).toBeGreaterThan(0);
    expect(loss.physicallyDamagedPanels).toBe(outcome.damagedModules);
    expect(loss.physicallyDamagedUnits).toBe(outcome.damagedUnits);
    expect(loss.unavailableAcKw).toBeCloseTo(outcome.offlineAc, 6);
    expect(loss.unavailableDcKwp).toBeCloseTo(outcome.offlineDc, 6);
    expect(loss.biEstimate).toBeCloseTo(loss.unavailableAcKw * 3.7 * 0.8 * 4.1 * loss.estimatedRepairDays, 6);
    expect(new Set(outcome.events).size).toBe(outcome.events.length);
    await expect(page.locator('#damaged-units')).toHaveText(String(loss.physicallyDamagedUnits));
    await expect(page.locator('#damaged-panels')).toHaveText(String(loss.physicallyDamagedPanels));
    await expect(page.locator('#dc-loss')).toHaveText(`${loss.unavailableDcKwp.toFixed(1)} / 230.4 kWp`);
    await expect(page.locator('#ac-loss')).toHaveText(`${loss.unavailableAcKw.toFixed(1)} / 200.0 kW`);
    await expect(page.locator('#pd-loss')).toHaveText(Math.round(loss.propertyDamageTwd).toLocaleString('en'));
    await expect(page.locator('#bi-loss')).toHaveText(Math.round(loss.biEstimate).toLocaleString('en'));
    await expect(page.locator('#gross-bi')).toHaveText(`TWD ${Math.round(loss.biEstimate).toLocaleString('en')}`);
    await expect(page.locator('#event-log li')).toHaveCount(outcome.events.length);
  });
}

test('switches X-Ray and cameras, changes both languages, and preserves the layout', async ({ page }, info) => {
  await page.goto('/');
  await page.locator('#xray').click();
  await expect(page.locator('#xray')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#tension-key')).toBeVisible();
  await page.locator('[data-camera="station"]').click();
  await expect(page.locator('#xray')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('[data-camera="xray"]').click();
  await expect(page.locator('#tension-key')).toBeVisible();
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByText('Floating Solar Loss Simulator', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Underwater X-Ray' })).toBeVisible();
  if (info.project.name !== 'desktop-1440') await page.locator('#panel-toggle').click();
  await expect(page.getByText('Illustrative Assumptions', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  expect(await page.locator('body').innerText()).not.toContain(String.fromCharCode(8212));
  await page.getByRole('button', { name: '中文' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hant-TW');
  await expect(page.getByText('示範假設參數', { exact: true })).toBeVisible();
  expect(await page.locator('body').innerText()).not.toContain(String.fromCharCode(8212));
  if (info.project.name !== 'desktop-1440') {
    await page.locator('#panel-close').click();
    await expect(page.locator('#claims')).toBeHidden();
    await expect(page.locator('#panel-toggle')).toBeFocused();
  }
});

test('pauses time, resumes, replays the seed, and resets losses', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.__FLOAT_RISK__));
  await page.locator('#seed').fill('93');
  await page.locator('[data-incident="impact"]').click();
  const firstRun = await page.evaluate(() => {
    const app = window.__FLOAT_RISK__;
    app.triggerAt('impact', 'MOD-U06-08', { seed: 93 });
    app.stepSim(0.5);
    const result = app.engine.getSnapshot();
    return { loss: result.loss, events: result.causalEvents };
  });
  await page.locator('#pause').click();
  await expect(page.locator('#pause')).toHaveText('繼續');
  const pausedAt = await page.evaluate(() => window.__FLOAT_RISK__.engine.getSnapshot().tick);
  await page.evaluate(() => window.__FLOAT_RISK__.stepSim(2));
  expect(await page.evaluate(() => window.__FLOAT_RISK__.engine.getSnapshot().tick)).toBe(pausedAt);
  await page.locator('#pause').click();
  await expect.poll(() => page.evaluate(() => window.__FLOAT_RISK__.engine.getSnapshot().tick)).toBeGreaterThan(pausedAt);
  await page.locator('#replay').click();
  const replay = await page.evaluate(() => {
    const result = window.__FLOAT_RISK__.engine.getSnapshot();
    return { loss: result.loss, events: result.causalEvents };
  });
  expect(replay).toEqual(firstRun);
  await page.locator('#reset').click();
  await expect(page.locator('#event-log li')).toHaveCount(0);
  await expect(page.locator('#damaged-panels')).toHaveText('0');
  await expect(page.locator('#pd-loss')).toHaveText('0');
  await expect(page.locator('#bi-loss')).toHaveText('0');
});
