// SPDX-License-Identifier: GPL-3.0-only
import type { Basemap } from '../../styles.ts';
import { SAMPLES } from '../samples.ts';
import { Stage } from './stage.tsx';

const description = `Where it is used: the public site and the admin 互助地圖. 危險區 (orange and white stripes) is a closed or dangerous area; 責任區 and 標示區 are a team's area and a marked place; a 標示區 only an admin sees ("hidden", not public) is dashed.
What decides the look: a 責任區 and a 標示區 (the hidden one too) have a fill that is whole at the outline, stays whole up to area.team.fadeStart / area.mark.fadeStart (0: from the edge) of the way to the deepest point inside, fades in a straight line to nothing at area.team.fadeEnd / area.mark.fadeEnd (0.4) and is clear inside that, so only a band along the outline is coloured; a long thin or L-shaped area fades across its width. A fadeEnd at or below fadeStart counts as just above it. An area has a boundary line only while it is selected (area.restEdge adds a thin one that is always there, width 0 is off; only the satellite map turns it on); a hidden 標示區 keeps its dashed line always. On the dark and satellite maps that part of the style replaces the colours, fills and edge it names. Fills, stripes and labels are always drawn. Dimmed is the admin 互助地圖's fade of the other areas while one is picked.`;

const data = SAMPLES.areas;

const meta = {
  title: 'Map/Overlays/Areas',
  parameters: { layout: 'padded' },
  argTypes: {
    basemap: { control: 'select', options: ['light', 'dark', 'satellite'] },
  },
  args: { basemap: 'light' as Basemap },
};
export default meta;

export const Areas = {
  render: ({ basemap }: { basemap: Basemap }) => (
    <Stage basemap={basemap} data={data} description={description} />
  ),
};
