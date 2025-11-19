// playwright.config.ts
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false, // sequential helps avoid multiple Edge contexts at once
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1, // only one worker so only one Edge instance launches
  reporter: 'html',

  timeout: 1800000, // 3 minutes per test (you can increase if needed)

  use: {
    headless: false, // visible browser
    channel: 'msedge', // specifically use Microsoft Edge
    trace: 'on-first-retry',
  },

  projects: [
    {
      name: 'Microsoft Edge',
      use: {
        ...devices['Desktop Edge'],
        channel: 'msedge', // ensures Edge is used
        headless: false,
      },
    },
  ],
});
