// SPDX-License-Identifier: GPL-3.0-only
import type { Basemap } from '../../styles.ts';
import { SAMPLES } from '../samples.ts';
import { Stage } from './stage.tsx';

const description = `Where it is used: every map that shows tickets, the public site's and the admin's (互助地圖 and the ticket board).
What decides the look: the colour is the ticket token (tokens.kind.ticket), the same one that colours its clusters. Its status is the fill: a ticket that is waiting (待處理, 已指派: not yet in progress) is a drop filled with the ticket colour and a light icon (tokens.onKind.ticket); one in progress (處理中) is a light drop outlined in the ticket colour (teardrop.outlineWidth) with the icon in the ticket colour. The icon is the ticket type's (rescue, supply, medical or hr); a ticket with no type has a burst. The picked ticket is ringed (tokens.selected) and larger; dimmed is a finished ticket (tokens.dimmedAlpha). A waiting ticket with a critical or high priority glows by its priority: critical in red, larger, with a slow pulse; high in amber, smaller and steady; medium and low, and any ticket in progress, do not glow (tokens.glow.critical and tokens.glow.high, glow.critical.* and glow.high.*). Nothing is written on the icon: hover it (tap on a touch screen) for 「title · status」 in one line.
Tickets cluster with tickets only, in a disc that is small under 10, medium under 100 and large beyond, within 80 px; a cluster glows with its most urgent waiting ticket, critical over high (glow.clusters). A cluster of tickets and one of stations that would touch are pushed apart on the screen. On the dark and satellite maps the style's dark or satellite part replaces the rings, glow sizes and kind colours it names.`;

const data = SAMPLES.ticket;

const meta = {
  title: 'Map/Overlays/Ticket',
  parameters: { layout: 'padded' },
  argTypes: {
    basemap: { control: 'select', options: ['light', 'dark', 'satellite'] },
  },
  args: { basemap: 'light' as Basemap },
};
export default meta;

export const Ticket = {
  render: ({ basemap }: { basemap: Basemap }) => (
    <Stage basemap={basemap} data={data} description={description} />
  ),
};
