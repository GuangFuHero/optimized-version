// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';

import { credits, drawnSources, onPhone } from '../src/attribution.ts';
import { basemapStyles, withoutSource } from '../src/styles.ts';

const style = (layers: object[]) =>
  ({ version: 8, sources: {}, layers }) as never;

describe('drawnSources', () => {
  it('lists the sources a visible layer uses, once', () => {
    const layers = [
      { id: '1', type: 'fill', source: 'a' },
      { id: '2', type: 'line', source: 'a' },
      { id: 'bg', type: 'background' },
    ];
    expect([...drawnSources(style(layers))]).toEqual(['a']);
  });

  it('leaves out the sources only hidden layers use', () => {
    const layers = [
      { id: '1', type: 'fill', source: 'a' },
      { id: '2', type: 'fill', source: 'b', layout: { visibility: 'none' } },
      { id: '3', type: 'fill', source: 'c', minzoom: 15 },
      { id: '4', type: 'fill', source: 'd', maxzoom: 15 },
    ];
    expect([...drawnSources(style(layers))]).toEqual(['a', 'c', 'd']);
    expect([...drawnSources(style(layers), 14.9)]).toEqual(['a', 'd']);
    expect([...drawnSources(style(layers), 15)]).toEqual(['a', 'c']);
  });
});

describe('credits', () => {
  it('names the sources the light style draws, in a fixed order', () => {
    expect(credits(basemapStyles.light)).toEqual([
      '© OpenStreetMap contributors, Overture Maps Foundation',
      'Mapterhorn',
      'Copernicus',
    ]);
  });

  it('keeps the elevation credits without contours, because the shaded relief still draws from the same data', () => {
    expect(credits(withoutSource(basemapStyles.light, 'contours'))).toEqual(
      credits(basemapStyles.light),
    );
  });

  it('names the elevation credits with 3D on, because the terrain draws the elevation data', () => {
    const noContours = withoutSource(basemapStyles.satellite, 'contours');
    expect(credits(noContours)).not.toContain('Mapterhorn');
    expect(credits(noContours, undefined, false, 5)).not.toContain(
      '© OpenStreetMap contributors, Overture Maps Foundation',
    );
    expect(credits(noContours, undefined, true)).toEqual(
      expect.arrayContaining(['Mapterhorn', 'Copernicus']),
    );
    // The contours source starts at zoom 11, so below it nothing draws from elevation data unless 3D is on.
    expect(credits(basemapStyles.satellite, undefined, false, 5)).not.toContain(
      'Mapterhorn',
    );
    expect(credits(basemapStyles.satellite, undefined, false, 11)).toContain(
      'Mapterhorn',
    );
    expect(credits(noContours, undefined, true, 5)).toContain('Mapterhorn');
  });

  it('names Mapterhorn and Copernicus only while a layer draws from elevation data', () => {
    const noElevation = style([{ id: '1', type: 'fill', source: 'protomaps' }]);
    expect(credits(noElevation)).toEqual(['© OpenStreetMap contributors']);
    expect(
      credits(style([{ id: '1', type: 'line', source: 'contours' }])),
    ).toEqual(['Mapterhorn', 'Copernicus']);
  });

  it('adds the satellite credit last once it is known, and only for the satellite style', () => {
    expect(credits(basemapStyles.satellite)).toEqual([
      '© OpenStreetMap contributors, Overture Maps Foundation',
      'Mapterhorn',
      'Copernicus',
    ]);
    expect(credits(basemapStyles.satellite, '© 內政部國土測繪中心')).toEqual([
      '© OpenStreetMap contributors, Overture Maps Foundation',
      'Mapterhorn',
      'Copernicus',
      '© 內政部國土測繪中心',
    ]);
    // A phone's line keeps the OpenStreetMap credit, with the Overture one cut back to it, and the satellite credit.
    expect(
      credits(basemapStyles.satellite, '© 內政部國土測繪中心').map((credit) =>
        onPhone(credit, '© 內政部國土測繪中心'),
      ),
    ).toEqual([
      '© OpenStreetMap contributors',
      '',
      '',
      '© 內政部國土測繪中心',
    ]);
    expect(credits(basemapStyles.light, '© 內政部國土測繪中心')).not.toContain(
      '© 內政部國土測繪中心',
    );
  });

  it('is empty without any layer', () => {
    expect(credits(style([]))).toEqual([]);
  });

  it('drops the buildings credit with the building layers, and keeps Overture while the counties draw', () => {
    const buildingsOnly = style([
      { id: 'b', type: 'fill-extrusion', source: 'buildings' },
    ]);
    expect(credits(buildingsOnly)).toEqual([
      '© OpenStreetMap contributors, Overture Maps Foundation',
    ]);
    expect(credits(withoutSource(buildingsOnly, 'buildings'))).toEqual([]);
    expect(credits(withoutSource(basemapStyles.light, 'buildings'))).toContain(
      '© OpenStreetMap contributors, Overture Maps Foundation',
    );
  });
});
