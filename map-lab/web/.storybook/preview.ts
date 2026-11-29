import type { Preview } from "@storybook/react-vite";

const preview: Preview = {
  // "all" shows the story on light, dark and satellite side by side. Crops of the three basemaps (made with `npm run render`, see the README), behind the overlays.
  globalTypes: {
    backdrop: { description: "Basemap behind the overlays", toolbar: { title: "Backdrop", items: ["light", "dark", "satellite", "all", "none"], dynamicTitle: true } },
  },
  initialGlobals: { backdrop: "light" },
  // The story's own "Save to overlays/app.json" is the only save: the built-in "Update story" would rewrite the story file and reset the controls.
  parameters: { layout: "padded", controls: { disableSaveFromUI: true } },
};
export default preview;
