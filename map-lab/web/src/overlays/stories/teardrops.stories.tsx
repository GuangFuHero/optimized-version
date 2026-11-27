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
  ...color("draftPoint.stroke"),
  ...number("draftPoint.strokeWidth", 1, 6, 0.5),
};

const meta = { title: "Overlays/Teardrop pins and draft point", argTypes: controls } satisfies Meta;
export default meta;

export const Teardrops: StoryObj = {
  args: defaultArgs(controls),
  render: (args, { initialArgs, globals }) => <Stage args={args} initialArgs={initialArgs} backdrop={globals.backdrop} data={(at) => SAMPLES.teardrops(at)} />,
};
