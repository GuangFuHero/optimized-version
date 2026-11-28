import type { Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { argTypesOf, defaultArgs, Stage } from "./stage.tsx";
import { AREA_CONTROLS, text } from "../controls.ts";

const controls = argTypesOf([...AREA_CONTROLS, text("sample.label")]);

const description = `Where it is used: the public site and the admin 互助地圖. 危險區 (orange and white stripes) is a closed or dangerous area; 責任區 and 標示區 are a team's area and a marked place; a 標示區 only an admin sees ("hidden", not public) is dashed.
What decides the look: a 責任區 and a 標示區 (the hidden one too) have a fill that is whole at the outline, stays whole up to area.team.fadeStart / area.mark.fadeStart (0: from the edge) of the way to the deepest point inside, fades in a straight line to nothing at area.team.fadeEnd / area.mark.fadeEnd (0.4) and is clear inside that, so only a band along the outline is coloured; a long thin or L-shaped area fades across its width. A fadeEnd at or below fadeStart counts as just above it. An area has a boundary line only while it is selected (area.restEdge adds a thin one that is always there, width 0 is off; only the satellite map turns it on); a hidden 標示區 keeps its dashed line always. On the dark and satellite maps the "dark" and "satellite" control groups of this story edit that part's colours, fills and edge (a setting the part does not name shows the value it inherits from the saved file, not from unsaved light edits, and moving it writes it into the part). Fills, stripes and labels are always drawn. Dimmed is the admin 互助地圖's fade of the other areas while one is picked.`;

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
