import type { ArgTypes, Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { alpha, color, defaultArgs, number, Stage, text } from "./stage.tsx";

const controls: ArgTypes = {
  ...color("cell.normal.fill"),
  ...color("cell.normal.edge"),
  ...color("cell.urgent.fill"),
  ...color("cell.urgent.edge"),
  ...alpha("cell.fillAlpha"),
  ...number("cell.edgeWidth", 0, 8, 0.5),
  ...number("cell.text.countSize", 10, 40),
  ...number("cell.text.unitSize", 8, 30),
  ...text("cell.text.unit"),
  ...number("sample.count", 1, 999),
};

const description = `Not used on the public site (the guest's tickets are pins at their H3 cell's centre, clustered). It stays here for the cell component and as the lab's hand-placed cell: a hexagon tinted orange, or red when an urgent ticket is in it, with 「N 求助」.`;

const meta = { title: "Overlays/H3 cells", argTypes: controls } satisfies Meta;
export default meta;

export const Cells: StoryObj = {
  args: defaultArgs(controls, { "sample.count": 12 }),
  render: (args, { initialArgs, globals }) => (
    <Stage
      args={args}
      initialArgs={initialArgs}
      backdrop={globals.backdrop}
      description={description}
      data={(at, s) => {
        const data = SAMPLES.cells(at);
        data.cells![0].count = Number(s["sample.count"]);
        return data;
      }}
    />
  ),
};
