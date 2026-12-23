import { chromium, webkit } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const mode = process.argv[2] || 'before';
const outDir = join('/workspace/float-risk-shots', mode);
mkdirSync(outDir, { recursive: true });

function computeGzipBundleKb() {
  const distDir = join(process.cwd(), 'dist');
  const files = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(html|css|js)$/i.test(entry.name)) files.push(full);
    }
  }
  walk(distDir);
  let totalBytes = 0;
  const breakdown = {};
  for (const f of files) {
    const gz = gzipSync(readFileSync(f)).length;
    totalBytes += gz;
    breakdown[f.replace(distDir + '/', '')] = Number((gz / 1024).toFixed(2));
  }
  return { totalKb: Number((totalBytes / 1024).toFixed(2)), breakdown };
}

const SHOTS = [
  {
    file: '01-overview.png',
    desc: 'Full site overview',
    setup: async (page) => {
      await page.evaluate(() => {
        window.__FLOAT_RISK__.reset(2026);
        window.__FLOAT_RISK__.setXray(false);
        window.__FLOAT_RISK__.setCameraView({ x: 46, y: 42, z: 48 }, { x: 4, y: 0, z: -10 });
      });
    },
  },
  {
    file: '02-module-closeup.png',
    desc: 'Solar module aluminum frame & half-cut cells close-up',
    setup: async (page) => {
      await page.evaluate(() => {
        window.__FLOAT_RISK__.reset(2026);
        window.__FLOAT_RISK__.setXray(false);
        // U06 is at (-5.8, 0.12, -4.8); modules at y=0.57
        window.__FLOAT_RISK__.setCameraView({ x: -2.6, y: 2.35, z: -1.4 }, { x: -5.4, y: 0.55, z: -4.4 });
      });
    },
  },
  {
    file: '03-float-waterline.png',
    desc: 'HDPE floats & maintenance walkway low-angle waterline view',
    setup: async (page) => {
      await page.evaluate(() => {
        window.__FLOAT_RISK__.reset(2026);
        window.__FLOAT_RISK__.setXray(false);
        // Gap between U06 (-5.8, -4.8) and U07 (+5.8, -4.8) / U10 (-5.8, +4.8)
        window.__FLOAT_RISK__.setCameraView({ x: 1.4, y: 1.35, z: 2.2 }, { x: -4.2, y: 0.18, z: -2.2 });
      });
    },
  },
  {
    file: '04-inverter-closeup.png',
    desc: 'Inverter platform, combiner box & cabling close-up',
    setup: async (page) => {
      await page.evaluate(() => {
        window.__FLOAT_RISK__.reset(2026);
        window.__FLOAT_RISK__.setXray(false);
        // INV-01 at (-11.6, 0.55, -26), CB-01 at (-11.6, 0.75, -9.6), CABLE-BRIDGE at z=-32
        window.__FLOAT_RISK__.setCameraView({ x: -5.2, y: 3.6, z: -20.2 }, { x: -11.4, y: 0.9, z: -26.2 });
      });
    },
  },
  {
    file: '05-pvstation-closeup.png',
    desc: 'Onshore PV Station transformer & switchgear close-up',
    setup: async (page) => {
      await page.evaluate(() => {
        window.__FLOAT_RISK__.reset(2026);
        window.__FLOAT_RISK__.setXray(false);
        // PV-STATION at (0, 1.1, -43), XFMR-01 at (-0.5, 1.3, -42.5), LV-SWG at (-3, 1.3, -41), MV-SWG at (2.2, 1.3, -43.5)
        window.__FLOAT_RISK__.setCameraView({ x: 5.5, y: 4.8, z: -34.2 }, { x: -0.2, y: 1.5, z: -42.8 });
      });
    },
  },
  {
    file: '06-incident-active.png',
    desc: 'Active incident damaged state (fire at U06 after 8s, fixed seed 2026)',
    setup: async (page) => {
      await page.evaluate(() => {
        window.__FLOAT_RISK__.reset(2026);
        window.__FLOAT_RISK__.setXray(false);
        window.__FLOAT_RISK__.triggerAt('fire', 'MOD-U06-10', { seed: 2026, windSpeed: 10 });
        for (let i = 0; i < 8; i++) window.__FLOAT_RISK__.stepSim(1);
        window.__FLOAT_RISK__.setCameraView({ x: 4.5, y: 7.5, z: 5.5 }, { x: -5.2, y: 0.6, z: -4.6 });
      });
    },
  },
];

async function waitFrames(page, n = 6) {
  await page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, n);
}

const server = spawn('npx', ['vite', 'preview', '--port', '4179', '--strictPort'], {
  stdio: 'pipe',
});

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Preview server timeout')), 15000);
  server.stdout.on('data', (d) => {
    if (d.toString().includes('4179')) {
      clearTimeout(timer);
      resolve();
    }
  });
  server.stderr.on('data', (d) => {
    if (d.toString().includes('4179')) {
      clearTimeout(timer);
      resolve();
    }
  });
});

const url = 'http://localhost:4179/';
const metricsReport = {
  mode,
  timestamp: new Date().toISOString(),
  gzipBundle: computeGzipBundleKb(),
  desktop: {},
  mobile390: {},
};

try {
  // Desktop 1440x900 Chromium
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__FLOAT_RISK__));
  await waitFrames(page, 18);
  metricsReport.desktop.idle = await page.evaluate(() => window.__FLOAT_RISK__.getMetrics());

  for (const shot of SHOTS) {
    await shot.setup(page);
    await waitFrames(page, 6);
    await page.waitForTimeout(150);
    await waitFrames(page, 3);
    await page.screenshot({ path: join(outDir, shot.file) });
    if (shot.file === '06-incident-active.png') {
      await waitFrames(page, 12);
      metricsReport.desktop.activeIncidentPeak = await page.evaluate(() => window.__FLOAT_RISK__.getMetrics());
    }
  }
  metricsReport.desktop.consoleErrors = consoleErrors.length;
  metricsReport.desktop.pageErrors = pageErrors.length;
  await browser.close();

  // Mobile 390x844 WebKit (matches Playwright mobile config)
  const mBrowser = await webkit.launch();
  const mContext = await mBrowser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  const mPage = await mContext.newPage();
  const mConsoleErrors = [];
  const mPageErrors = [];
  mPage.on('console', (m) => { if (m.type() === 'error') mConsoleErrors.push(m.text()); });
  mPage.on('pageerror', (e) => mPageErrors.push(e.message));

  await mPage.goto(url, { waitUntil: 'networkidle' });
  await mPage.waitForFunction(() => Boolean(window.__FLOAT_RISK__));
  await waitFrames(mPage, 20);
  metricsReport.mobile390.idle = await mPage.evaluate(() => window.__FLOAT_RISK__.getMetrics());

  // Trigger fire & sample peak during active particles
  await mPage.evaluate(() => {
    window.__FLOAT_RISK__.triggerAt('fire', 'MOD-U06-10', { seed: 2026, windSpeed: 10 });
    for (let i = 0; i < 8; i++) window.__FLOAT_RISK__.stepSim(1);
  });
  await waitFrames(mPage, 20);
  metricsReport.mobile390.activeIncidentPeak = await mPage.evaluate(() => window.__FLOAT_RISK__.getMetrics());
  metricsReport.mobile390.consoleErrors = mConsoleErrors.length;
  metricsReport.mobile390.pageErrors = mPageErrors.length;
  await mBrowser.close();

  writeFileSync(join(outDir, 'metrics.json'), JSON.stringify(metricsReport, null, 2));
  console.log(JSON.stringify(metricsReport, null, 2));
} finally {
  server.kill('SIGTERM');
}
