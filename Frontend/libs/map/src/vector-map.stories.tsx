// SPDX-License-Identifier: GPL-3.0-only
import { useState } from 'react';

import scene from './overlays/stories/scene-sample.json' with { type: 'json' };
import type { SceneItem } from './overlays/scene.ts';
import { VectorMap, type VectorMapProps } from './vector-map.tsx';

// Guangfu, with the basemap, the contour lines and 3D as controls. The component draws the map of the public site and the admin.
const meta = {
  title: 'Map/VectorMap',
  component: VectorMap,
  parameters: { layout: 'padded' },
  argTypes: {
    basemap: { control: 'select', options: ['light', 'dark', 'satellite'] },
    contours: { control: 'boolean' },
    threeD: { control: 'boolean' },
  },
  args: {
    basemap: 'light',
    contours: true,
    threeD: false,
    creditsHref: '#',
    initialViewState: { longitude: 121.4099, latitude: 23.6446, zoom: 14 },
  } satisfies VectorMapProps,
  render: (args: VectorMapProps) => (
    <div style={{ width: 960, height: 540 }}>
      <VectorMap {...args} />
    </div>
  ),
};

export default meta;
export const Default = {};

// The items of a sample scene around Guangfu: pan and zoom to see them cluster, hover one for its tooltip, click one to pick it.
function WithItemsDemo(props: VectorMapProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  return (
    <div style={{ width: 960, height: 540 }}>
      <VectorMap
        {...props}
        items={scene.items as SceneItem[]}
        selectedId={selectedId}
        onSelect={setSelectedId}
      />
    </div>
  );
}

export const WithItems = {
  argTypes: {
    clusterAppearance: { control: 'select', options: ['gradient', 'solid'] },
  },
  args: {
    clusterAppearance: 'gradient',
    initialViewState: scene.view,
  } satisfies Partial<VectorMapProps>,
  render: (args: VectorMapProps) => <WithItemsDemo {...args} />,
};
