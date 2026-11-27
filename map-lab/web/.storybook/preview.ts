import type { Preview } from "@storybook/react-vite";

const preview: Preview = {
  // Crops of the three basemaps (made with `npm run render`, see the README), behind the overlays.
  globalTypes: {
    backdrop: { description: "Basemap behind the overlays", toolbar: { title: "Backdrop", items: ["light", "dark", "satellite", "none"], dynamicTitle: true } },
  },
  initialGlobals: { backdrop: "light" },
  parameters: { layout: "padded" },
};
export default preview;
