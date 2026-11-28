import type { ArgTypes, Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { alpha, bool, color, defaultArgs, number, Stage } from "./stage.tsx";

const controls: ArgTypes = {
  ...color("tokens.kind.building"),
  ...color("tokens.onKind.building"),
  ...color("tokens.shadow.building"),
  ...color("tokens.selected"),
  ...alpha("tokens.dimmedAlpha"),
  ...bool("building.showCount"),
  ...number("teardrop.square.size", 16, 44),
  ...number("teardrop.square.radius", 0, 20),
  ...number("teardrop.badge.height", 10, 28),
  ...number("teardrop.badge.textSize", 8, 18),
  ...number("teardrop.ringWidth", 0, 6, 0.5),
  ...number("teardrop.selectedScale", 1, 1.6, 0.01),
  ...color("tooltip.background"),
  ...number("tooltip.titleSize", 10, 22),
};

const description = `Where it is used: the public site's map shows an open building (開啟空間) as a card with its open tickets; the admin 互助地圖 shows a space as a square. One square with the Building icon, HC's proposal for both.
What decides the look: the colour is the building token (tokens.kind.building). A small badge on the square holds its count of open tickets and is shown when building.showCount is on and there is at least one. The picked building is ringed (tokens.selected) and larger; dimmed is a space whose tickets are all done. Hover it (tap on a touch screen) for 「name · N 件」 in one line.
A building never joins a cluster.`;

const meta = { title: "Overlays/Building", argTypes: controls } satisfies Meta;
export default meta;

export const Building: StoryObj = {
  args: defaultArgs(controls),
  render: (args, { initialArgs, globals }) => <Stage args={args} initialArgs={initialArgs} backdrop={globals.backdrop} description={description} data={(at) => SAMPLES.building(at)} />,
};
