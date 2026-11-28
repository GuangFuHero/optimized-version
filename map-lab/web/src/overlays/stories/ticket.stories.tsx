import type { Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { argTypesOf, defaultArgs, Stage } from "./stage.tsx";
import { CONTROLS } from "../controls.ts";

const controls = argTypesOf(CONTROLS.ticket);

const description = `Where it is used: every map that shows tickets (the public site's map, the admin 互助地圖 and ticket board). This one icon set, the admin's teardrop, is HC's proposal for all of them; today the public site draws a round pin and the admin a dot or a drop.
What decides the look: the colour is the ticket token (tokens.kind.ticket), the same one that colours its clusters. Its status is the fill: a ticket that is waiting (待處理, 已指派: not yet in progress) is a drop filled with the ticket colour and a light icon (tokens.onKind.ticket); one in progress (處理中) is a light drop outlined in the ticket colour (teardrop.outlineWidth) with the icon in the ticket colour. The icon is a burst. The picked ticket is ringed (tokens.selected) and larger; dimmed is a finished ticket (tokens.dimmedAlpha). A waiting ticket with a critical or high priority glows by its priority: critical in red, larger, with a slow pulse; high in amber, smaller and steady; medium and low, and any ticket in progress, do not glow (tokens.glow.critical and tokens.glow.high, glow.critical.* and glow.high.*). Nothing is written on the icon: hover it (tap on a touch screen) for 「title · status」 in one line.
Tickets cluster with tickets only, in a disc that is small under 10, medium under 100 and large beyond, within 80 px; a cluster glows with its most urgent waiting ticket, critical over high (glow.clusters). A cluster of tickets and one of stations that would touch are pushed apart on the screen. On the dark crop (the dark backdrop, and the dark part of "all") a control whose setting the style's dark part also names (the rings, the glow sizes, the kind colours) does not move anything, because the controls edit the light settings: tune the dark values on the Design tokens page and, with the dark style active, in map-lab's panel.`;

const meta = { title: "Overlays/Ticket", argTypes: controls } satisfies Meta;
export default meta;

export const Ticket: StoryObj = {
  args: defaultArgs(controls),
  render: (args, { initialArgs, globals }) => <Stage args={args} initialArgs={initialArgs} backdrop={globals.backdrop} description={description} data={(at) => SAMPLES.ticket(at)} />,
};
