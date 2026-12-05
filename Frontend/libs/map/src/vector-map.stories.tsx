// SPDX-License-Identifier: GPL-3.0-only
import { VectorMap, type VectorMapProps } from './vector-map.tsx';

// Guangfu, with the basemap and the contour lines as controls. The component draws the map of the public site and the admin.
const meta = {
  title: 'Map/VectorMap',
  component: VectorMap,
  parameters: { layout: 'padded' },
  argTypes: {
    basemap: { control: 'select', options: ['light', 'dark', 'satellite'] },
    contours: { control: 'boolean' },
  },
  args: {
    basemap: 'light',
    contours: true,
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
