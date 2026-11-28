import type { Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { argTypesOf, defaultArgs, Stage } from "./stage.tsx";
import { CONTROLS } from "../controls.ts";

const controls = argTypesOf(CONTROLS.building);

const description = `Where it is used: the public site's map shows an open building (開啟空間) as a card with its open tickets; the admin 互助地圖 shows a space as a square. One square with the Building icon, HC's proposal for both.
What decides the look: the colour is the building token (tokens.kind.building). A small badge on the square holds its count of open tickets and is shown when building.showCount is on and there is at least one. The picked building is ringed (tokens.selected) and larger; dimmed is a space whose tickets are all done. Hover it (tap on a touch screen) for 「name · N 件」 in one line.
A building never joins a cluster. On the dark crop (the dark backdrop, and the dark part of "all") a control whose setting the style's dark part also names (the rings, the glow sizes, the kind colours) does not move anything, because the controls edit the light settings: tune the dark values on the Design tokens page and, with the dark style active, in map-lab's panel.`;

const meta = { title: "Overlays/Building", argTypes: controls } satisfies Meta;
export default meta;

export const Building: StoryObj = {
  args: defaultArgs(controls),
  render: (args, { initialArgs, globals }) => <Stage args={args} initialArgs={initialArgs} backdrop={globals.backdrop} description={description} data={(at) => SAMPLES.building(at)} />,
};
