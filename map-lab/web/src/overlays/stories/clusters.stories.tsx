import type { ArgTypes, Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { color, defaultArgs, number, Stage } from "./stage.tsx";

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
  ...number("sample.count", 1, 999),
};

const meta = { title: "Overlays/Clusters", argTypes: controls } satisfies Meta;
export default meta;

export const Clusters: StoryObj = {
  args: defaultArgs(controls, { "sample.count": 27 }),
  render: (args, { initialArgs, globals }) => (
    <Stage
      args={args}
      initialArgs={initialArgs}
      backdrop={globals.backdrop}
      data={(at, s) => {
        const data = SAMPLES.clusters(at);
        for (const cluster of data.clusters!) if (cluster.count === 27) cluster.count = Number(s["sample.count"]);
        return data;
      }}
    />
  ),
};
