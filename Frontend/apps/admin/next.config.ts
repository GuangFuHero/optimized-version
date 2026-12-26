// SPDX-License-Identifier: GPL-3.0-only
import { composePlugins, withNx } from '@nx/next';
import type { WithNxOptions } from '@nx/next/plugins/with-nx';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { contentSecurityPolicy } from '@rescue-frontend/modules/content-security-policy';

// On every response, as the site's (apps/demo/next.config.js), which explains each.
const securityHeaders = [
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=604800; includeSubDomains',
  },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-site' },
  { key: 'Content-Security-Policy', value: contentSecurityPolicy() },
];

// The map's tile-reading workers are served from the app itself, copied from the installed packages,
// so nothing is fetched from another site and they match the loaders the map runs.
function copyMapWorkers() {
  const mapRequire = createRequire(
    path.join(__dirname, '../../libs/map/package.json'),
  );
  const folder = path.join(__dirname, 'public/map-workers');
  fs.mkdirSync(folder, { recursive: true });
  for (const [user, loader, file] of [
    ['@deck.gl-community/geo-layers', '@loaders.gl/mvt', 'mvt-worker.js'],
    ['@deck.gl/geo-layers', '@loaders.gl/terrain', 'terrain-worker.js'],
  ]) {
    const entry = createRequire(mapRequire.resolve(user)).resolve(loader);
    fs.copyFileSync(
      path.join(path.dirname(entry), file),
      path.join(folder, file),
    );
  }
}
copyMapWorkers();

const nextConfig = {
  nx: {},
  poweredByHeader: false,
  reactCompiler: true,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  transpilePackages: [
    '@rescue-frontend/ui',
    '@rescue-frontend/modules',
    '@rescue-frontend/leaflet',
    '@rescue-frontend/map',
    '@rescue-frontend/data-access',
  ],
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../..'),
  turbopack: { root: path.join(__dirname, '../..') },
} satisfies WithNxOptions;

export default composePlugins(withNx)(nextConfig);
