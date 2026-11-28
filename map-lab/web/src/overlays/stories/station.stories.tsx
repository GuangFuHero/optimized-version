import type { ArgTypes, Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { alpha, color, defaultArgs, number, Stage } from "./stage.tsx";

const controls: ArgTypes = {
  ...color("tokens.kind.station"),
  ...color("tokens.onKind.station"),
  ...color("tokens.shadow.station"),
  ...color("tokens.selected"),
  ...alpha("tokens.dimmedAlpha"),
  ...alpha("tokens.clusterTint"),
  ...number("teardrop.station.size", 16, 44),
  ...number("teardrop.station.radius", 0, 20),
  ...number("teardrop.ringWidth", 0, 6, 0.5),
  ...number("teardrop.selectedScale", 1, 1.6, 0.01),
  ...number("cluster.ringWidth", 0, 8, 0.5),
  ...number("cluster.sizes.small.diameter", 24, 80),
  ...number("cluster.sizes.medium.diameter", 24, 80),
  ...number("cluster.sizes.large.diameter", 24, 80),
  ...color("tooltip.background"),
  ...number("tooltip.titleSize", 10, 22),
};

const description = `Where it is used: every map that shows stations (the public site's map, the admin 互助地圖). One square with the station type's icon, HC's proposal for all of them; today the public site draws a round blue pin and the admin a dark square.
What decides the look: the colour is the station token (tokens.kind.station), the same one that colours station clusters; the icon is the station type's (the Frontend's station type icons: 加水, 避難, 洗澡, 廁所, 交通, 醫療, 物資, 加油, 充電, 發電, 通訊, and 站點 for a type outside the list). The picked station is ringed (tokens.selected) and larger; dimmed is a station that is not active. Hover it (tap on a touch screen) for 「title · station type」 in one line.
Stations cluster with stations only; a station cluster and a ticket cluster that would touch are pushed apart on the screen.`;

const meta = { title: "Overlays/Station", argTypes: controls } satisfies Meta;
export default meta;

export const Station: StoryObj = {
  args: defaultArgs(controls),
  render: (args, { initialArgs, globals }) => <Stage args={args} initialArgs={initialArgs} backdrop={globals.backdrop} description={description} data={(at) => SAMPLES.station(at)} />,
};
