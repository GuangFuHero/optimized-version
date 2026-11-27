import type { ArgTypes, Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { alpha, color, defaultArgs, number, Stage } from "./stage.tsx";

const controls: ArgTypes = {
  ...number("teardrop.drop.size", 10, 40),
  ...number("teardrop.square.size", 10, 40),
  ...number("teardrop.dot.size", 6, 30),
  ...number("teardrop.station.size", 10, 40),
  ...alpha("teardrop.alpha"),
  ...alpha("teardrop.dimmedAlpha"),
  ...number("teardrop.selectedScale", 1, 1.6, 0.01),
  ...color("teardrop.ringColor"),
  ...color("teardrop.inkColor"),
  ...color("teardrop.colors.priority.critical"),
  ...color("teardrop.colors.stationType.shelter"),
  ...color("teardrop.colors.stationSquare"),
  ...color("draftPoint.stroke"),
  ...number("draftPoint.strokeWidth", 1, 6, 0.5),
};

const description = `Where it is used: only on admin pages.
· drop: a station on the station admin map (coloured by its type), or a ticket on the admin ticket board (coloured by its priority: critical red, high amber, medium and low blue). On the ticket board a ticket is "urgent" when its priority is critical or high.
· square (with the Building icon): a 開啟空間 space on the ticket board, coloured by its highest priority, grey with no tickets.
· dot: a ticket on the admin 互助地圖, coloured by priority; station square: a station there, a dark rounded square (not coloured by type) with its type's icon.
What decides the look: dimmed = a finished ticket, a station that is not active, or a space whose tickets are all done; selected = the pin whose panel is open (ringed, larger). The clusters on these maps are the flat "solid" discs. Hover a pin for its name (a title and a subtitle in the app).`;

const meta = { title: "Overlays/Teardrop pins and draft point", argTypes: controls } satisfies Meta;
export default meta;

export const Teardrops: StoryObj = {
  args: defaultArgs(controls),
  render: (args, { initialArgs, globals }) => <Stage args={args} initialArgs={initialArgs} backdrop={globals.backdrop} description={description} data={(at) => SAMPLES.teardrops(at)} />,
};
