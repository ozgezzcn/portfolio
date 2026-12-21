import { defineConfig } from '@playwright/test';

// Runs against the production build. Locally: npm run build && npm run preview (port 4500).
// In CI (CI=true) Playwright starts the preview itself, unless BASE_URL points at a deployed site.
const ci = !!process.env.CI;
const live = !!process.env.BASE_URL; // testing a deployed site: no local server
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  workers: 2,
  retries: ci ? 1 : 0,
  timeout: 90_000,
  reporter: ci ? [['list']] : [['list'], ['json', { outputFile: 'qa-artifacts/results/e2e.json' }]],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:4500',
    // Real GPU on Windows dev machines; Linux CI falls back to Chromium's software WebGL.
    launchOptions: { args: process.platform === 'win32' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : [] },
  },
  ...(ci && !live ? { webServer: { command: 'npm run preview', url: 'http://127.0.0.1:4500', reuseExistingServer: false, timeout: 60_000 } } : {}),
});
