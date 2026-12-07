// SPDX-License-Identifier: GPL-3.0-only
import { defineConfig } from 'vitest/config';

/**
 * Node-environment tests for the modules lib's pure logic (first use: the guest location cells in
 * `src/map/location-cells.ts`). Same shape as `libs/ui/vitest.config.ts`: no jsdom and no React
 * plugin until a component test actually needs them.
 */
export default defineConfig({
  test: {
    name: 'modules',
    root: __dirname,
    include: ['src/**/*.spec.ts'],
    environment: 'node',
    reporters: ['default'],
    // Users are in Taiwan, so tests run on that clock. This keeps date tests independent of the
    // machine's time zone.
    env: { TZ: 'Asia/Taipei' },
  },
});
