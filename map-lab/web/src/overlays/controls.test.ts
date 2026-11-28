import { describe, expect, it } from "vitest";
import { ALL_PATHS, AREA_CONTROLS, CONTROLS, TICKET_CONTROLS, applyEdits, controlsFor, hasEdits } from "./controls.ts";
import { BUNDLED_STYLE, getIn, setIn, withBasemap } from "./index.ts";
import { COMPONENTS } from "./scene.ts";
import { argName, argTypesOf } from "./stories/stage.tsx";
import { default as areas } from "./stories/areas.stories.tsx";
import { default as building } from "./stories/building.stories.tsx";
import { default as cells } from "./stories/cells.stories.tsx";
import { default as station } from "./stories/station.stories.tsx";
import { default as ticket } from "./stories/ticket.stories.tsx";

describe("one list of controls for the stories and the panel", () => {
  const stories = { areas, ticket, station, building, cells };
  it.each(Object.entries(stories))("the %s story's controls are the shared list plus its sample ones", (kind, meta) => {
    const keys = Object.keys(meta.argTypes ?? {});
    const shared = ({ ticket: TICKET_CONTROLS, areas: AREA_CONTROLS }[kind] ?? CONTROLS[kind as keyof typeof CONTROLS]).map((c) => argName(c.path));
    expect(keys.filter((k) => !k.startsWith("sample__"))).toEqual(shared);
  });
  it("every path of every list is a value in the saved style, so a control always has something to show", () => {
    for (const path of ALL_PATHS) expect(getIn(BUNDLED_STYLE, path), path).not.toBeUndefined();
  });
  it("a number control keeps its range in the story's control", () => {
    expect(argTypesOf([CONTROLS.areas.find((c) => c.path === "area.team.fadeEnd")!])).toEqual({ area__team__fadeEnd: { name: "area.team.fadeEnd", table: { category: "light" }, control: { type: "number", min: 0, max: 1, step: 0.01 } } });
  });
  it("the areas list has each kind's fillAlpha, fadeStart and fadeEnd and the hazard's fillAlpha", () => {
    const paths = CONTROLS.areas.map((c) => c.path);
    for (const p of ["area.hazard.fillAlpha", "area.team.fillAlpha", "area.team.fadeStart", "area.team.fadeEnd", "area.mark.fillAlpha", "area.mark.fadeStart", "area.mark.fadeEnd"]) expect(paths).toContain(p);
  });
  it("each kind of placed component has a list", () => {
    expect(controlsFor("area-team")?.list).toBe(CONTROLS.areas);
    expect(controlsFor("teardrop-ticket-urgent")?.list).toBe(CONTROLS.ticket);
    expect(controlsFor("teardrop-station")?.list).toBe(CONTROLS.station);
    expect(controlsFor("teardrop-building")?.list).toBe(CONTROLS.building);
    expect(controlsFor("cell")?.list).toBe(CONTROLS.cells);
    expect(controlsFor(null)).toBeNull();
  });
  it("every component but the draft point gets a list, so a new one cannot silently get no panel", () => {
    for (const c of COMPONENTS.filter((c) => c.key !== "draft-point")) expect(controlsFor(c.key), c.key).not.toBeNull();
    expect(controlsFor("draft-point")).toBeNull();
  });
});

describe("applying an edit", () => {
  const edited = setIn(BUNDLED_STYLE, "area.hazard.fillAlpha", 0.05);
  it("changes only that path", () => {
    expect(JSON.parse(JSON.stringify(edited))).toEqual(setIn(JSON.parse(JSON.stringify(BUNDLED_STYLE)), "area.hazard.fillAlpha", 0.05));
    expect(edited.area.team).toBe(BUNDLED_STYLE.area.team);
    expect(hasEdits(edited, BUNDLED_STYLE)).toBe(true);
    expect(hasEdits(BUNDLED_STYLE, BUNDLED_STYLE)).toBe(false);
  });
  it("a dark edit is a change of the dark part only: the light settings stay, and it is saved on its own", () => {
    const dark = setIn(BUNDLED_STYLE, "dark.tokens.kind.ticket", "#112233");
    expect(hasEdits(dark, BUNDLED_STYLE)).toBe(true);
    const saved = applyEdits(BUNDLED_STYLE, dark, BUNDLED_STYLE);
    expect(saved.dark.tokens.kind.ticket).toBe("#112233");
    expect(saved.tokens).toBe(BUNDLED_STYLE.tokens);
    expect(withBasemap(saved, "dark").tokens.kind.ticket).toBe("#112233");
    expect(withBasemap(saved, "dark").tokens.kind.station).toBe(BUNDLED_STYLE.dark.tokens.kind.station);
  });
  it("lands on a file that changed meanwhile without undoing the file's other changes", () => {
    const file = setIn(BUNDLED_STYLE, "area.team.fillAlpha", 0.5);
    const result = applyEdits(file, edited, BUNDLED_STYLE);
    expect(result.area.hazard.fillAlpha).toBe(0.05);
    expect(result.area.team.fillAlpha).toBe(0.5);
  });
});
