import type { StorybookConfig } from "@storybook/react-vite";

// The stories draw through the same overlay code as map-lab and read and save the same overlays/app.json,
// so `MAPLAB_API` must point at a running map-lab server (vite.config.ts proxies /overlays to it).
const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  stories: ["../src/overlays/stories/*.stories.tsx"],
  addons: [],
  viteFinal: (config) => ({ ...config, server: { ...config.server, proxy: { "/overlays": process.env.MAPLAB_API ?? "http://localhost:18795" } } }),
};
export default config;
