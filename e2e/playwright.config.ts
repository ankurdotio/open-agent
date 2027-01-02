import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { CLIENT_URL, HEALTH_URL, SERVER_URL } from './test-config.ts';

const serverRoot = fileURLToPath(new URL('../server', import.meta.url));
const clientRoot = fileURLToPath(new URL('../client', import.meta.url));

const inheritedEnv = Object.fromEntries(
  Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
);

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: CLIENT_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'npm run test:e2e:server',
      cwd: serverRoot,
      url: HEALTH_URL,
      timeout: 120_000,
      reuseExistingServer: false,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 5174 --strictPort',
      cwd: clientRoot,
      url: CLIENT_URL,
      timeout: 120_000,
      reuseExistingServer: false,
      env: { ...inheritedEnv, VITE_API_PROXY: SERVER_URL },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
