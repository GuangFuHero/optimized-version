// SPDX-License-Identifier: GPL-3.0-only
//@ts-check

const { composePlugins, withNx } = require('@nx/next');
const fs = require('fs');
const { createRequire } = require('module');
const path = require('path');
const {
  contentSecurityPolicy,
} = require('@rescue-frontend/modules/content-security-policy');

// On every response, the API's and the static files' too; the admin app sends the same
// (apps/admin/next.config.ts).
const securityHeaders = [
  // HTTPS only on this host and those under it, for a week: a browser keeps to it that long, with no
  // way to take it back sooner. A year once every host under the domain is known to be HTTPS only.
  // Not preloaded, which is harder still to undo.
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=604800; includeSubDomains',
  },
  // No other site frames these pages; SAMEORIGIN rather than DENY leaves their own frames working.
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Other sites can't embed these responses (an <img> isn't checked by CORS); the public site and
  // back office, on the same site, still can.
  { key: 'Cross-Origin-Resource-Policy', value: 'same-site' },
  // Where scripts, styles, images and fetches may come from; libs/modules/src/http says why each.
  { key: 'Content-Security-Policy', value: contentSecurityPolicy() },
];

// The map's tile-reading workers are served from the site itself, so nothing is fetched from another
// site and the security policy needs no change. They are copied from the installed packages, so they
// always match the loaders the map runs.
function copyMapWorkers() {
  const mapRequire = createRequire(
    path.join(__dirname, '../../libs/map/package.json'),
  );
  const folder = path.join(__dirname, 'public/map-workers');
  fs.mkdirSync(folder, { recursive: true });
  // Each loader is found the way the package that uses it finds it.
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

/**
 * @type {import('@nx/next/plugins/with-nx').WithNxOptions}
 **/
const nextConfig = {
  // Use this to set Nx-specific options
  // See: https://nx.dev/recipes/next/next-config-setup
  nx: {},
  poweredByHeader: false,
  reactCompiler: true,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  async redirects() {
    const adminAppUrl =
      process.env.ADMIN_APP_URL ??
      (process.env.NODE_ENV === 'production'
        ? undefined
        : 'http://localhost:3001');

    return adminAppUrl
      ? [
          {
            source: '/admin/:path*',
            destination: `${adminAppUrl}/:path*`,
            permanent: false,
          },
        ]
      : [];
  },

  transpilePackages: [
    '@rescue-frontend/ui',
    '@rescue-frontend/modules',
    '@rescue-frontend/leaflet',
    '@rescue-frontend/map',
    '@rescue-frontend/data-access',
  ],
  // Standalone output for a lean production Docker image: a self-contained server.js plus
  // traced node_modules. outputFileTracingRoot points at the monorepo root so workspace
  // libs are traced correctly.
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../..'),
  turbopack: {
    root: path.join(__dirname, '../..'),
  },
};

const plugins = [
  // Add more Next.js plugins to this list if needed.
  withNx,
];

module.exports = composePlugins(...plugins)(nextConfig);
