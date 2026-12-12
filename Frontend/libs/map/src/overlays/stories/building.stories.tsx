// SPDX-License-Identifier: GPL-3.0-only
import type { Basemap } from '../../styles.ts';
import { SAMPLES } from '../samples.ts';
import { Stage } from './stage.tsx';

const description = `Where it is used: the public site's map and the admin 互助地圖, for an open building (開啟空間) with its open tickets. One square with the Building icon.
What decides the look: the colour is the building token (tokens.kind.building). A small badge on the square holds its count of open tickets and is shown when building.showCount is on and there is at least one. The picked building is ringed (tokens.selected) and larger; dimmed is a space whose tickets are all done. Hover it (tap on a touch screen) for 「name · N 件」 in one line.
A building never joins a cluster. On the dark and satellite maps the style's dark or satellite part replaces the colours it names.`;

const data = SAMPLES.building;

const meta = {
  title: 'Map/Overlays/Building',
  parameters: { layout: 'padded' },
  argTypes: {
    basemap: { control: 'select', options: ['light', 'dark', 'satellite'] },
  },
  args: { basemap: 'light' as Basemap },
};
export default meta;

export const Building = {
  render: ({ basemap }: { basemap: Basemap }) => (
    <Stage basemap={basemap} data={data} description={description} />
  ),
};
