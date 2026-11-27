import type { ArgTypes, Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { alpha, color, defaultArgs, number, Stage, text } from "./stage.tsx";

const controls: ArgTypes = {
  ...number("pin.size", 20, 60),
  ...number("pin.ringWidth", 0, 6, 0.5),
  ...alpha("pin.alpha"),
  ...color("pin.ticket.fill"),
  ...color("pin.ticket.glyph"),
  ...color("pin.station.fill"),
  ...number("pin.selected.scale", 1, 1.6, 0.01),
  ...color("pin.selected.outline"),
  ...number("pin.label.textSize", 9, 20),
  ...color("pin.label.background"),
  ...alpha("pin.label.alpha"),
  ...color("pin.label.borderTicket"),
  ...color("building.borderColor"),
  ...number("building.borderWidth", 0, 6, 0.5),
  ...text("sample.label"),
  ...number("sample.tickets", 0, 999),
};
const samples = { "sample.label": "三樓需要輪椅協助", "sample.tickets": 3 };

const meta = { title: "Overlays/Pins and building cards", argTypes: controls } satisfies Meta;
export default meta;

export const Pins: StoryObj = {
  args: defaultArgs(controls, samples),
  render: (args, { initialArgs, globals }) => (
    <Stage
      args={args}
      initialArgs={initialArgs}
      backdrop={globals.backdrop}
      data={(at, s) => {
        const data = SAMPLES.pins(at);
        data.pins![0].label = String(s["sample.label"]);
        data.buildings![0].tickets = Number(s["sample.tickets"]);
        return data;
      }}
    />
  ),
};
