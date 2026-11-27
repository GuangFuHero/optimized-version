import type { ArgTypes, Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { alpha, bool, color, defaultArgs, number, Stage } from "./stage.tsx";

const controls: ArgTypes = {
  ...number("cluster.ringWidth", 0, 8, 0.5),
  ...color("cluster.ringColor"),
  ...number("cluster.sizes.small.diameter", 24, 80),
  ...number("cluster.sizes.medium.diameter", 24, 80),
  ...number("cluster.sizes.large.diameter", 24, 80),
  ...number("cluster.sizes.small.textSize", 8, 24),
  ...color("cluster.ticket.from"),
  ...color("cluster.ticket.to"),
  ...color("cluster.station.from"),
  ...color("cluster.station.to"),
  ...color("cluster.solid.fill"),
  ...bool("glow.clusters"),
  ...color("glow.color"),
  ...number("glow.size", 0, 30),
  ...alpha("glow.strength"),
  ...bool("glow.pulse"),
  ...number("sample.count", 1, 999),
};

const description = `Where it is used: wherever pins crowd. The site's clusters are gradient discs (orange when most of the members are tickets, blue when most are stations); the admin station map and ticket board use the flat "solid" disc. A disc is small under 10 members, medium under 100, large beyond; it joins members within 80 px.
What decides the look: a cluster holding an urgent ticket glows like an urgent pin (glow.clusters, on by default). Hover a cluster (tap on a touch screen) for how many and the titles of the first few.`;

const meta = { title: "Overlays/Clusters", argTypes: controls } satisfies Meta;
export default meta;

export const Clusters: StoryObj = {
  args: defaultArgs(controls, { "sample.count": 27 }),
  render: (args, { initialArgs, globals }) => (
    <Stage
      args={args}
      initialArgs={initialArgs}
      backdrop={globals.backdrop}
      description={description}
      data={(at, s) => {
        const data = SAMPLES.clusters(at);
        for (const cluster of data.clusters!) if (cluster.count === 27) cluster.count = Number(s["sample.count"]);
        return data;
      }}
    />
  ),
};
