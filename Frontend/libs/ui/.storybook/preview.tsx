// SPDX-License-Identifier: GPL-3.0-only
import { CssBaseline, ThemeProvider } from '@mui/material';
import type { Preview } from '@storybook/react-vite';

import { theme } from '../src';

// The recorded tiles have no file extension, so Storybook's static server sends no content type for them; the loaders need it to read an image.
const IMAGE_TYPES = { satellite: 'image/jpeg', terrain: 'image/webp' };
const fetchTile = window.fetch;
window.fetch = async (input, init) => {
  const response = await fetchTile(input, init);
  const url = input instanceof Request ? input.url : String(input);
  const kind = /\/api\/v1\/map\/tile\/(satellite|terrain)\//.exec(url)?.[1];
  if (!kind || !response.ok) return response;
  const headers = new Headers(response.headers);
  headers.set('content-type', IMAGE_TYPES[kind as keyof typeof IMAGE_TYPES]);
  return new Response(response.body, { status: response.status, headers });
};

const preview = {
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  decorators: [
    (Story) => (
      <ThemeProvider theme={theme} defaultMode="light" storageManager={null}>
        <CssBaseline />
        <Story />
      </ThemeProvider>
    ),
  ],
} satisfies Preview;

export default preview;
