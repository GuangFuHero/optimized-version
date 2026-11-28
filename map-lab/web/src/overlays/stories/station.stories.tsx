import type { Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { argTypesOf, defaultArgs, Stage } from "./stage.tsx";
import { CONTROLS } from "../controls.ts";

const controls = argTypesOf(CONTROLS.station);

const description = `Where it is used: every map that shows stations (the public site's map, the admin 互助地圖). One square with the station type's icon, HC's proposal for all of them; today the public site draws a round blue pin and the admin a dark square.
What decides the look: the colour is the station token (tokens.kind.station), the same one that colours station clusters; the icon is the station type's (the Frontend's station type icons: 加水, 避難, 洗澡, 廁所, 交通, 醫療, 物資, 加油, 充電, 發電, 通訊, and 站點 for a type outside the list). The picked station is ringed (tokens.selected) and larger; dimmed is a station that is not active. Hover it (tap on a touch screen) for 「title · station type」 in one line.
Stations cluster with stations only; a station cluster and a ticket cluster that would touch are pushed apart on the screen. On the dark crop (the dark backdrop, and the dark part of "all") a control whose setting the style's dark part also names (the rings, the glow sizes, the kind colours) does not move anything, because the controls edit the light settings: tune the dark values on the Design tokens page and, with the dark style active, in map-lab's panel.`;

const meta = { title: "Overlays/Station", argTypes: controls } satisfies Meta;
export default meta;

export const Station: StoryObj = {
  args: defaultArgs(controls),
  render: (args, { initialArgs, globals }) => <Stage args={args} initialArgs={initialArgs} backdrop={globals.backdrop} description={description} data={(at) => SAMPLES.station(at)} />,
};
