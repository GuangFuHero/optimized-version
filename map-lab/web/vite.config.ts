import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const PEERS = [
  "@deck.gl/core",
  "@deck.gl/layers",
  "@deck.gl/extensions",
  "@deck.gl/geo-layers",
  "@luma.gl/core",
  "@luma.gl/engine",
  "@loaders.gl/core",
  "@deck.gl-community/geo-layers",
];
const server = process.env.MAPLAB_API ?? "http://localhost:18790";

export default defineConfig({
  plugins: [react()],
  // The package's GeoJSON worker does not start when Vite pre-bundles it.
  optimizeDeps: {
    exclude: ["@tangram.gl/basemap-layers"],
    // Only the excluded package imports these, so Vite would not pre-bundle them, and their
    // CommonJS dependencies (earcut, long, ...) then fail to load as ES modules.
    include: PEERS,
  },
  resolve: { dedupe: PEERS },
  server: {
    port: Number(process.env.MAPLAB_WEB_PORT ?? 15790),
    strictPort: true,
    proxy: {
      "/tiles": server,
      "/style": server,
      "/overlays": server,
      "/scenes": server,
      "/assets": server,
      "/live": server,
    },
  },
});
