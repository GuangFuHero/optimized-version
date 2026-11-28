import { getIn, setIn } from "./style.ts";

/** One setting the style section of map-lab's panel and a Storybook story both offer: a dotted path into the overlay style, and how to edit it. */
export interface Control {
  path: string;
  type: "color" | "number" | "text" | "bool" | "object";
  min?: number;
  max?: number;
  step?: number;
}

export const color = (path: string): Control => ({ path, type: "color" });
export const number = (path: string, min = 0, max = 100, step = 1): Control => ({ path, type: "number", min, max, step });
export const alpha = (path: string) => number(path, 0, 1, 0.01);
export const text = (path: string): Control => ({ path, type: "text" });
export const bool = (path: string): Control => ({ path, type: "bool" });
export const object = (path: string): Control => ({ path, type: "object" });

/** The settings of each kind of component, in the order the panel and the story show them. */
export const CONTROLS: Record<"areas" | "ticket" | "station" | "building" | "cells", Control[]> = {
  areas: [
    color("tokens.area.hazardStripe"),
    number("area.hazard.stripeWidth", 2, 24),
    number("area.hazard.stripeGap", 2, 24),
    number("area.hazard.stripeAngle", 0, 180),
    alpha("area.hazard.fillAlpha"),
    color("tokens.area.hazardEdge"),
    number("area.hazard.edgeWidth", 0, 8, 0.5),
    color("tokens.area.team"),
    alpha("area.team.fillAlpha"),
    alpha("area.team.fadeStart"),
    alpha("area.team.fadeEnd"),
    number("area.team.edgeWidth", 0, 8, 0.5),
    color("tokens.area.mark"),
    alpha("area.mark.fillAlpha"),
    alpha("area.mark.fadeStart"),
    alpha("area.mark.fadeEnd"),
    alpha("area.hidden.fillAlpha"),
    object("area.hidden.dash"),
    number("area.restEdge.width", 0, 4, 0.5),
    color("area.restEdge.color"),
    alpha("area.restEdge.alpha"),
    number("area.label.textSize", 9, 22),
  ],
  ticket: [
    color("tokens.kind.ticket"),
    color("tokens.onKind.ticket"),
    color("tokens.shadow.ticket"),
    alpha("tokens.shadowStrength"),
    color("tokens.glow.critical"),
    color("tokens.glow.high"),
    color("tokens.selected"),
    alpha("tokens.dimmedAlpha"),
    alpha("tokens.dimmedGrey"),
    color("tokens.dimmedFill"),
    color("tokens.dimmedInk"),
    alpha("tokens.clusterTint"),
    color("tokens.clusterText"),
    number("teardrop.drop.size", 16, 44),
    color("teardrop.ringColor"),
    number("teardrop.ringWidth", 0, 6, 0.5),
    number("teardrop.outlineWidth", 0, 6, 0.5),
    number("teardrop.selectedScale", 1, 1.6, 0.01),
    number("glow.critical.size", 0, 30),
    alpha("glow.critical.strength"),
    bool("glow.critical.pulse"),
    number("glow.high.size", 0, 30),
    alpha("glow.high.strength"),
    bool("glow.high.pulse"),
    number("glow.critical.ringWidth", 0, 8, 0.5),
    bool("glow.critical.ping"),
    number("glow.high.ringWidth", 0, 8, 0.5),
    bool("glow.high.ping"),
    number("glow.ringGap", 0, 8, 0.5),
    number("glow.keylineWidth", 0, 4, 0.5),
    color("glow.keylineColor"),
    number("glow.pingScale", 1, 3, 0.1),
    alpha("glow.pingOpacity"),
    bool("glow.clusters"),
    number("glow.pulsePeriod", 0.5, 10, 0.5),
    alpha("glow.minOpacity"),
    color("cluster.ringColor"),
    number("cluster.ringWidth", 0, 8, 0.5),
    number("cluster.sizes.small.diameter", 24, 80),
    number("cluster.sizes.medium.diameter", 24, 80),
    number("cluster.sizes.large.diameter", 24, 80),
    color("tooltip.background"),
    number("tooltip.titleSize", 10, 22),
    number("tooltip.maxWidth", 120, 480),
  ],
  station: [
    color("tokens.kind.station"),
    color("tokens.onKind.station"),
    color("tokens.shadow.station"),
    alpha("tokens.shadowStrength"),
    color("tokens.selected"),
    alpha("tokens.dimmedAlpha"),
    alpha("tokens.dimmedGrey"),
    color("tokens.dimmedFill"),
    color("tokens.dimmedInk"),
    alpha("tokens.clusterTint"),
    number("teardrop.station.size", 16, 44),
    number("teardrop.station.radius", 0, 20),
    color("teardrop.ringColor"),
    number("teardrop.ringWidth", 0, 6, 0.5),
    number("teardrop.selectedScale", 1, 1.6, 0.01),
    color("cluster.ringColor"),
    number("cluster.ringWidth", 0, 8, 0.5),
    number("cluster.sizes.small.diameter", 24, 80),
    number("cluster.sizes.medium.diameter", 24, 80),
    number("cluster.sizes.large.diameter", 24, 80),
    color("tooltip.background"),
    number("tooltip.titleSize", 10, 22),
  ],
  building: [
    color("tokens.kind.building"),
    color("tokens.onKind.building"),
    color("tokens.shadow.building"),
    alpha("tokens.shadowStrength"),
    color("tokens.selected"),
    alpha("tokens.dimmedAlpha"),
    alpha("tokens.dimmedGrey"),
    color("tokens.dimmedFill"),
    color("tokens.dimmedInk"),
    bool("building.showCount"),
    number("teardrop.square.size", 16, 44),
    number("teardrop.square.radius", 0, 20),
    number("teardrop.badge.height", 10, 28),
    number("teardrop.badge.textSize", 8, 18),
    color("teardrop.ringColor"),
    number("teardrop.ringWidth", 0, 6, 0.5),
    number("teardrop.selectedScale", 1, 1.6, 0.01),
    color("tooltip.background"),
    number("tooltip.titleSize", 10, 22),
  ],
  cells: [
    color("tokens.kind.ticket"),
    color("cell.urgent.fill"),
    color("cell.urgent.edge"),
    alpha("cell.fillAlpha"),
    number("cell.edgeWidth", 0, 8, 0.5),
    number("cell.text.countSize", 10, 40),
    number("cell.text.unitSize", 8, 30),
    text("cell.text.unit"),
  ],
};

/** The list of controls for a placed component (areas share one list, as the two area stories' settings are one story). */
export function controlsFor(component: string | null | undefined): { title: string; list: Control[] } | null {
  if (!component) return null;
  if (component.startsWith("area-")) return { title: "Areas", list: CONTROLS.areas };
  if (component === "teardrop-ticket-urgent" || component === "teardrop-ticket-in-progress") return { title: "Ticket", list: CONTROLS.ticket };
  if (component === "teardrop-station") return { title: "Station", list: CONTROLS.station };
  if (component === "teardrop-building") return { title: "Building", list: CONTROLS.building };
  if (component === "cell") return { title: "H3 cell", list: CONTROLS.cells };
  return null;
}

/** Each of `list`'s controls, and for those on `paths` also its `dark.` and `satellite.` twin (the same control on the path of that part of the style): what a story offers for the settings the dark and satellite maps tune. */
const withTwins = (list: Control[], paths: string[]): Control[] => [
  ...list,
  ...(["dark", "satellite"] as const).flatMap((part) => list.filter((c) => paths.includes(c.path)).map((c) => ({ ...c, path: `${part}.${c.path}` }))),
];

/** The ticket controls and the twins of the glow settings. */
export const TICKET_CONTROLS = withTwins(CONTROLS.ticket, [
  "tokens.glow.critical", "tokens.glow.high",
  "glow.critical.ringWidth", "glow.critical.size", "glow.critical.strength", "glow.critical.ping",
  "glow.high.ringWidth", "glow.high.size", "glow.high.strength", "glow.high.ping",
  "glow.ringGap", "glow.keylineWidth", "glow.keylineColor", "glow.pingScale", "glow.pingOpacity", "glow.pulsePeriod", "glow.minOpacity", "glow.clusters",
]);

/** The area controls and the twins of the 責任區 and 標示區 settings (colour, fill and fade of each, the always-on edge). */
export const AREA_CONTROLS = withTwins(CONTROLS.areas, [
  "tokens.area.team", "area.team.fillAlpha", "area.team.fadeStart", "area.team.fadeEnd",
  "tokens.area.mark", "area.mark.fillAlpha", "area.mark.fadeStart", "area.mark.fadeEnd", "area.hidden.fillAlpha",
  "area.restEdge.width", "area.restEdge.color", "area.restEdge.alpha",
]);

/** The dotted paths of every control. */
export const ALL_PATHS = [...new Set(Object.values(CONTROLS).flat().map((c) => c.path))];
/** The paths a person can edit: each control's, and its `dark.` and `satellite.` twins (the setting on those maps). */
const EDITABLE = [...ALL_PATHS, ...ALL_PATHS.map((p) => `dark.${p}`), ...ALL_PATHS.map((p) => `satellite.${p}`)];

/** The style `live` as an edit of `saved` laid onto `base`: only the control paths where `live` differs from `saved` are copied, so a file changed since `saved` keeps its other changes. */
export function applyEdits<T>(base: T, live: T, saved: T): T {
  let result = base;
  for (const path of EDITABLE) {
    const [now, was] = [getIn(live, path), getIn(saved, path)];
    if (JSON.stringify(now) !== JSON.stringify(was)) result = setIn(result, path, now);
  }
  return result;
}

/** Whether any control differs between two styles. */
export const hasEdits = (live: unknown, saved: unknown) => EDITABLE.some((p) => JSON.stringify(getIn(live, p)) !== JSON.stringify(getIn(saved, p)));
