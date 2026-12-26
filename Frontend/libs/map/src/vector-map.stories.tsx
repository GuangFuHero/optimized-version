// SPDX-License-Identifier: GPL-3.0-only
import { useState } from 'react';

import guest from './overlays/stories/scene-guest.json' with { type: 'json' };
import scene from './overlays/stories/scene-sample.json' with { type: 'json' };
import type { SceneItem } from './overlays/scene.ts';
import { VectorMap, type VectorMapProps } from './vector-map.tsx';

// Guangfu, with the basemap, the contour lines and 3D as controls. The component draws the map of the public site and the admin.
const meta = {
  title: 'Map/VectorMap',
  component: VectorMap,
  parameters: {
    layout: 'padded',
    docs: {
      description: {
        component:
          "In Storybook the satellite photo and the 3D terrain do not draw, because only the vector tiles are recorded; the app's backend serves the rest.",
      },
    },
  },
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
function WithItemsDemo({
  items,
  ...props
}: VectorMapProps & { items: SceneItem[] }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  return (
    <div style={{ width: 960, height: 540 }}>
      <VectorMap
        {...props}
        items={items}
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
  render: (args: VectorMapProps) => (
    <WithItemsDemo {...args} items={scene.items as SceneItem[]} />
  ),
};

// A guest's tickets, each at the centre of its H3 cell as the backend sends them: a cell's tickets are one stack at every zoom.
export const GuestView = {
  parameters: {
    docs: {
      description: {
        story:
          'The positions are cell centres as the backend sends them for a guest at this zoom (resolution 8); zooming the story does not ask for new cells.',
      },
    },
  },
  args: {
    guestView: true,
    initialViewState: guest.view,
  } satisfies Partial<VectorMapProps>,
  render: (args: VectorMapProps) => (
    <WithItemsDemo {...args} items={guest.items as SceneItem[]} />
  ),
};

// Click corners to draw an outline, and click the last one again to finish it; then drag a corner, click one away, or click a 「+」 to add one.
function AreaEditingDemo(props: VectorMapProps) {
  const [points, setPoints] = useState<[number, number][]>([]);
  const [finished, setFinished] = useState(false);
  return (
    <div style={{ width: 960, height: 540 }}>
      <VectorMap
        {...props}
        {...(finished
          ? { editArea: { points, invalid: false, onChange: setPoints } }
          : {
              drawArea: {
                points,
                invalid: false,
                onChange: setPoints,
                onFinish: () => setFinished(true),
              },
              cursor: 'crosshair',
              doubleClickZoom: false,
            })}
      />
    </div>
  );
}

export const AreaEditing = {
  parameters: {
    docs: {
      description: {
        story:
          'The outline is always valid here: checking that it does not cross itself is the page’s job, and the map only draws what it is told.',
      },
    },
  },
  render: (args: VectorMapProps) => <AreaEditingDemo {...args} />,
};
