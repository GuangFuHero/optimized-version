// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { Box, Link, Stack, Typography } from '@mui/material';

import { designTokens, displayTextSize } from '@rescue-frontend/ui';

import { CREDITS_WORDING } from './credits-wording';

const { color } = designTokens;

/** 地圖資料來源: what the map draws from, and the licence notice each source asks for. */
export function CreditsPage() {
  return (
    <Box
      sx={{
        height: '100%',
        overflowY: 'auto',
        bgcolor: color.bg.neutral.subtle,
      }}
    >
      <Stack
        spacing={3}
        sx={{ maxWidth: 760, mx: 'auto', px: 2, pt: 3, pb: 8 }}
      >
        <Typography
          component="h1"
          sx={{
            color: color.fg.neutral.default,
            fontSize: displayTextSize[24],
            lineHeight: 1.3,
            fontWeight: 700,
          }}
        >
          {CREDITS_WORDING.title}
        </Typography>

        {CREDITS_WORDING.sections.map((section) => (
          <Stack key={section.heading} component="section" spacing={0.75}>
            <Typography
              component="h2"
              sx={{
                color: color.fg.neutral.default,
                fontSize: displayTextSize[18],
                lineHeight: 1.4,
                fontWeight: 700,
              }}
            >
              {section.heading}
            </Typography>
            {section.lines.map((line) => (
              <Typography
                key={line.text}
                sx={{
                  color: color.fg.neutral.subtle,
                  fontSize: displayTextSize[15],
                  lineHeight: 1.8,
                  textWrap: 'pretty',
                  overflowWrap: 'anywhere',
                }}
              >
                {line.href ? (
                  <Link
                    href={line.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    sx={{ color: color.brand.secondary.subtle }}
                  >
                    {line.text}
                  </Link>
                ) : (
                  line.text
                )}
              </Typography>
            ))}
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}
