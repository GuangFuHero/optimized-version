import type { ArgTypes, Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { alpha, color, defaultArgs, number, object, Stage, text } from "./stage.tsx";

const controls: ArgTypes = {
  ...color("area.hazard.stripe"),
  ...number("area.hazard.stripeWidth", 2, 24),
  ...number("area.hazard.stripeGap", 2, 24),
  ...number("area.hazard.stripeAngle", 0, 180),
  ...alpha("area.hazard.fillAlpha"),
  ...color("area.hazard.edge"),
  ...number("area.hazard.edgeWidth", 0, 8, 0.5),
  ...color("area.team.color"),
  ...alpha("area.team.fillAlpha"),
  ...number("area.team.edgeWidth", 0, 8, 0.5),
  ...color("area.mark.color"),
  ...alpha("area.mark.fillAlpha"),
  ...alpha("area.hidden.fillAlpha"),
  ...object("area.hidden.dash"),
  ...number("area.label.textSize", 9, 22),
  ...text("sample.label"),
};

const meta = { title: "Overlays/Areas", argTypes: controls } satisfies Meta;
export default meta;

export const Areas: StoryObj = {
  args: defaultArgs(controls, { "sample.label": "危險區 · 淹水" }),
  render: (args, { initialArgs, globals }) => (
    <Stage
      args={args}
      initialArgs={initialArgs}
      backdrop={globals.backdrop}
      data={(at, s) => {
        const data = SAMPLES.areas(at);
        data.areas![0].label = String(s["sample.label"]);
        return data;
      }}
    />
  ),
};
