import { expect, test } from '@playwright/test';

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
    expect(loss.biEstimate).toBeCloseTo(loss.unavailableAcKw * 3.7 * 4.1 * loss.estimatedRepairDays, 6);
    expect(new Set(outcome.events).size).toBe(outcome.events.length);
    await expect(page.locator('#damaged-units')).toHaveText(String(loss.physicallyDamagedUnits));
    await expect(page.locator('#damaged-panels')).toHaveText(String(loss.physicallyDamagedPanels));
    await expect(page.locator('#dc-loss')).toHaveText(`${loss.unavailableDcKwp.toFixed(1)} / 230.4 kWp`);
    await expect(page.locator('#ac-loss')).toHaveText(`${loss.unavailableAcKw.toFixed(1)} / 200.0 kW`);
    await expect(page.locator('#pd-loss')).toHaveText(Math.round(loss.propertyDamageTwd).toLocaleString('en'));
    await expect(page.locator('#bi-loss')).toHaveText(Math.round(loss.biEstimate).toLocaleString('en'));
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
