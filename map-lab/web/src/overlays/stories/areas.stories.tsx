import type { ArgTypes, Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { alpha, color, defaultArgs, number, object, Stage, text } from "./stage.tsx";

const controls: ArgTypes = {
  ...color("tokens.area.hazardStripe"),
  ...number("area.hazard.stripeWidth", 2, 24),
  ...number("area.hazard.stripeGap", 2, 24),
  ...number("area.hazard.stripeAngle", 0, 180),
  ...alpha("area.hazard.fillAlpha"),
  ...color("tokens.area.hazardEdge"),
  ...number("area.hazard.edgeWidth", 0, 8, 0.5),
  ...color("tokens.area.team"),
  ...alpha("area.team.fillAlpha"),
  ...alpha("area.team.fadeStart"),
  ...alpha("area.team.fadeEnd"),
  ...number("area.team.edgeWidth", 0, 8, 0.5),
  ...color("tokens.area.mark"),
  ...alpha("area.mark.fillAlpha"),
  ...alpha("area.mark.fadeStart"),
  ...alpha("area.mark.fadeEnd"),
  ...alpha("area.hidden.fillAlpha"),
  ...object("area.hidden.dash"),
  ...number("area.label.textSize", 9, 22),
  ...text("sample.label"),
};

const description = `Where it is used: the public site and the admin 互助地圖. 危險區 (orange and white stripes) is a closed or dangerous area; 責任區 and 標示區 are a team's area and a marked place; a 標示區 only an admin sees ("hidden", not public) is dashed.
What decides the look: a 責任區 and a 標示區 (the hidden one too) have a fill that is whole at the outline, stays whole up to area.team.fadeStart / area.mark.fadeStart (0: from the edge) of the way to the deepest point inside, fades in a straight line to nothing at area.team.fadeEnd / area.mark.fadeEnd (0.4) and is clear inside that, so only a band along the outline is coloured; a long thin or L-shaped area fades across its width. A fadeEnd at or below fadeStart counts as just above it. An area has a boundary line only while it is selected; a hidden 標示區 keeps its dashed line always. Fills, stripes and labels are always drawn. Dimmed is the admin 互助地圖's fade of the other areas while one is picked.`;

const meta = { title: "Overlays/Areas", argTypes: controls } satisfies Meta;
export default meta;

export const Areas: StoryObj = {
  args: defaultArgs(controls, { "sample.label": "危險區 · 淹水" }),
  render: (args, { initialArgs, globals }) => (
    <Stage
      args={args}
      initialArgs={initialArgs}
      backdrop={globals.backdrop}
      description={description}
      data={(at, s) => {
        const data = SAMPLES.areas(at);
        data.areas![0].label = String(s["sample.label"]);
        return data;
      }}
    />
  ),
};
