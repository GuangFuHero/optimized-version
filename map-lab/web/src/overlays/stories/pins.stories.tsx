import type { ArgTypes, Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { alpha, bool, color, defaultArgs, number, Stage, text } from "./stage.tsx";

const controls: ArgTypes = {
  ...number("pin.size", 20, 60),
  ...number("pin.ringWidth", 0, 6, 0.5),
  ...alpha("pin.alpha"),
  ...color("pin.ticket.fill"),
  ...color("pin.ticket.glyph"),
  ...color("pin.station.fill"),
  ...number("pin.selected.scale", 1, 1.6, 0.01),
  ...color("pin.selected.outline"),
  ...color("glow.color"),
  ...number("glow.size", 0, 30),
  ...alpha("glow.strength"),
  ...bool("glow.pulse"),
  ...number("glow.pulsePeriod", 0.5, 10, 0.5),
  ...bool("building.showCount"),
  ...color("building.borderColor"),
  ...number("building.borderWidth", 0, 6, 0.5),
  ...color("tooltip.background"),
  ...number("tooltip.titleSize", 10, 22),
  ...text("sample.label"),
  ...number("sample.tickets", 0, 999),
};
const samples = { "sample.label": "三樓需要輪椅協助", "sample.tickets": 3 };

const description = `Where it is used: the public site's map (and the admin 互助地圖 draws the same ticket and station pins' data as dots and squares, see the teardrop story). A round pin is a ticket (orange) or a station (blue, with its type's icon); a building card is an open building (開啟空間) on the site, with its count of open tickets.
What decides the look: a ticket is urgent when it is not yet assigned, accepted or in progress and its priority is not low or medium (the Frontend's resolveTicketVariant; otherwise it is "in progress", the hammer). An urgent pin glows (glow.*; the pulse is off by default). The picked pin is ringed and larger. Pins carry no text: hover a pin (tap it on a touch screen; try touch mode below) for its name and its status or station type; a building card shows its count when building.showCount is on.
The admin ticket board colours its own pins by priority instead (critical or high is "urgent" there, whatever the status).`;

const meta = { title: "Overlays/Pins and building cards", argTypes: controls } satisfies Meta;
export default meta;

export const Pins: StoryObj = {
  args: defaultArgs(controls, samples),
  render: (args, { initialArgs, globals }) => (
    <Stage
      args={args}
      initialArgs={initialArgs}
      backdrop={globals.backdrop}
      description={description}
      data={(at, s) => {
        const data = SAMPLES.pins(at);
        const first = data.pins!.find((p) => p.kind === "ticket-urgent")!;
        first.label = String(s["sample.label"]);
        first.tip = { ...first.tip!, title: first.label };
        data.buildings![0].tickets = Number(s["sample.tickets"]);
        data.buildings![0].tip = { ...data.buildings![0].tip!, lines: [`${data.buildings![0].tickets} 件`] };
        return data;
      }}
    />
  ),
};
