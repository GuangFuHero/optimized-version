import type { ArgTypes, Meta, StoryObj } from "@storybook/react-vite";
import { SAMPLES } from "../samples.ts";
import { alpha, bool, color, defaultArgs, number, Stage } from "./stage.tsx";

const controls: ArgTypes = {
  ...color("tokens.kind.ticket"),
  ...color("tokens.onKind.ticket"),
  ...color("tokens.shadow.ticket"),
  ...color("tokens.urgent"),
  ...color("tokens.selected"),
  ...alpha("tokens.dimmedAlpha"),
  ...alpha("tokens.clusterTint"),
  ...color("tokens.clusterText"),
  ...number("teardrop.drop.size", 16, 44),
  ...number("teardrop.ringWidth", 0, 6, 0.5),
  ...number("teardrop.selectedScale", 1, 1.6, 0.01),
  ...number("glow.size", 0, 30),
  ...alpha("glow.strength"),
  ...bool("glow.clusters"),
  ...bool("glow.pulse"),
  ...number("glow.pulsePeriod", 0.5, 10, 0.5),
  ...number("cluster.ringWidth", 0, 8, 0.5),
  ...number("cluster.sizes.small.diameter", 24, 80),
  ...number("cluster.sizes.medium.diameter", 24, 80),
  ...number("cluster.sizes.large.diameter", 24, 80),
  ...color("tooltip.background"),
  ...number("tooltip.titleSize", 10, 22),
  ...number("tooltip.maxWidth", 120, 480),
};

const description = `Where it is used: every map that shows tickets (the public site's map, the admin 互助地圖 and ticket board). This one icon set, the admin's teardrop, is HC's proposal for all of them; today the public site draws a round pin and the admin a dot or a drop.
What decides the look: the colour is the ticket token (tokens.kind.ticket), the same one that colours its clusters. A ticket is urgent when it is not yet assigned, accepted or in progress and its priority is not low or medium (the Frontend's resolveTicketVariant): it carries the burst and glows (tokens.urgent, glow.*; the pulse is off by default); otherwise it is "in progress" with the hammer. The picked ticket is ringed (tokens.selected) and larger; dimmed is a finished ticket (tokens.dimmedAlpha). Nothing is written on the icon: hover it (tap on a touch screen) for 「title · status」 in one line.
Tickets cluster with tickets only, in a disc that is small under 10, medium under 100 and large beyond, within 80 px; a cluster holding an urgent ticket glows too (glow.clusters). A cluster of tickets and one of stations that would touch are pushed apart on the screen.`;

const meta = { title: "Overlays/Ticket", argTypes: controls } satisfies Meta;
export default meta;

export const Ticket: StoryObj = {
  args: defaultArgs(controls),
  render: (args, { initialArgs, globals }) => <Stage args={args} initialArgs={initialArgs} backdrop={globals.backdrop} description={description} data={(at) => SAMPLES.ticket(at)} />,
};
