// SPDX-License-Identifier: GPL-3.0-only
import type { Basemap } from '../../styles.ts';
import { SAMPLES } from '../samples.ts';
import { Stage } from './stage.tsx';

const description = `Where it is used: every map that shows stations, the public site's and the admin's 互助地圖. One square with the station type's icon.
What decides the look: the colour is the station token (tokens.kind.station), the same one that colours station clusters; the icon is the station type's (加水, 避難, 洗澡, 廁所, 交通, 醫療, 物資, 加油, 充電, 發電, 通訊, and 站點 for a type outside the list). The picked station is ringed (tokens.selected) and larger; dimmed is a station that is not active. Hover it (tap on a touch screen) for 「title · station type」 in one line.
Stations cluster with stations only; a station cluster and a ticket cluster that would touch are pushed apart on the screen. On the dark and satellite maps the style's dark or satellite part replaces the colours it names.`;

const data = SAMPLES.station;

const meta = {
  title: 'Map/Overlays/Station',
  parameters: { layout: 'padded' },
  argTypes: {
    basemap: { control: 'select', options: ['light', 'dark', 'satellite'] },
  },
  args: { basemap: 'light' as Basemap },
};
export default meta;

export const Station = {
  render: ({ basemap }: { basemap: Basemap }) => (
    <Stage basemap={basemap} data={data} description={description} />
  ),
};
