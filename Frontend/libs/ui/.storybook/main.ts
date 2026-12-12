// SPDX-License-Identifier: GPL-3.0-only
import type { StorybookConfig } from '@storybook/react-vite';

const config = {
  stories: [
    '../src/**/*.stories.@(ts|tsx)',
    '../../modules/src/briefing/**/*.stories.@(ts|tsx)',
    '../../map/src/**/*.stories.@(ts|tsx)',
  ],
  staticDirs: ['../../map/fixtures'],
  addons: ['@storybook/addon-docs'],
  framework: '@storybook/react-vite',
  features: {
    sidebarOnboardingChecklist: false,
    menuOnboardingChecklist: false,
  },
} satisfies StorybookConfig;

export default config;
