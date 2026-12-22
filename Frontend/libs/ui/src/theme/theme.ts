// SPDX-License-Identifier: GPL-3.0-only
/**
 * MUI v9 theme — built on M3 color tokens.
 *
 * Uses `extendTheme` (CSS variables mode) with the light color scheme only.
 * The frontend is currently locked to light mode, so we do not emit dark
 * color-scheme variables.
 *
 * Provider usage:
 *   import { CssVarsProvider } from '@mui/material/styles';
 *   <CssVarsProvider theme={theme} defaultMode="light">…</CssVarsProvider>
 */
import type { CssVarsTheme } from '@mui/material/styles';
import { extendTheme } from '@mui/material/styles';

import { designExtensions } from './bridge';
import {
  designTokens,
  IOS_NO_ZOOM_INPUT_PX,
  TOUCH_FIELD_MEDIA,
} from './design-tokens';
import {
  colorSchemes as cs,
  moduleColorSchemes,
  shape,
  typography,
  type RescueModuleColorScheme,
} from './tokens';

declare module '@mui/material/styles' {
  interface BreakpointOverrides {
    mobile: true;
    tablet: true;
    desktop: true;
  }

  interface ColorSystemOptions {
    rescue?: RescueModuleColorScheme;
  }

  interface ColorSystem {
    rescue: RescueModuleColorScheme;
  }

  interface ThemeVars {
    rescue: RescueModuleColorScheme;
  }
}

const { color, focusRing } = designTokens;

// An autofilled input, hovered, focused or pressed too, its class doubled (see `MuiInputBase` below).
const AUTOFILLED = ['', ':hover', ':focus', ':active']
  .map((state) => `&&:-webkit-autofill${state}`)
  .join(', ');

export const theme = extendTheme({
  breakpoints: {
    values: {
      xs: 0,
      sm: 600,
      md: 900,
      lg: 1200,
      xl: 1536,
      mobile: 0,
      tablet: 768,
      desktop: 1200,
    },
  },

  colorSchemes: {
    light: {
      rescue: moduleColorSchemes.light,
      palette: {
        primary: {
          main: cs.light.primary,
          light: cs.light.primaryContainer,
          dark: cs.light.onPrimaryContainer,
          contrastText: cs.light.onPrimary,
        },
        secondary: {
          main: cs.light.secondary,
          light: cs.light.secondaryContainer,
          dark: cs.light.onSecondaryContainer,
          contrastText: cs.light.onSecondary,
        },
        error: {
          main: cs.light.error,
          light: cs.light.errorContainer,
          dark: cs.light.onErrorContainer,
          contrastText: cs.light.onError,
        },
        warning: {
          main: cs.light.warning,
          light: cs.light.warningContainer,
          dark: cs.light.onWarningContainer,
          contrastText: cs.light.onWarning,
        },
        success: {
          main: cs.light.safe,
          light: cs.light.safeContainer,
          dark: cs.light.onSafeContainer,
          contrastText: cs.light.onSafe,
        },
        background: {
          default: cs.light.background,
          // `paper` is what Card, Dialog, Menu and Drawer sit on — surfaces ABOVE the page, so it
          // has to be lighter than `default`, not darker. It was `surfaceContainer`, which under
          // the design system's ramp is the *sunken* tint (#EDF2F7, darker than the #F6FAFF page):
          // every raised surface read as a recess. `surfaceContainerLowest` is the white the design
          // system calls `bg.neutral.default` and uses for cards.
          paper: cs.light.surfaceContainerLowest,
        },
        text: {
          primary: cs.light.onSurface,
          secondary: cs.light.onSurfaceVariant,
          // Was `onSurfaceVariant`, the same value as `secondary` — disabled text rendered
          // identically to ordinary secondary text, so nothing looked disabled. M3 has no
          // disabled role; the design system does.
          disabled: designExtensions.disabled.foreground,
        },
        divider: cs.light.outlineVariant,
      },
    },
  },

  typography: {
    fontFamily: typography.fontFamily,
    h1: { fontWeight: 700, letterSpacing: '-0.025em' },
    h2: { fontWeight: 700, letterSpacing: '-0.015em' },
    h3: { fontWeight: 600, letterSpacing: '-0.01em' },
    h4: { fontWeight: 600 },
    h5: { fontWeight: 600 },
    h6: { fontWeight: 600 },
    subtitle1: { fontWeight: 500 },
    subtitle2: { fontWeight: 500 },
    body1: { fontWeight: 400, lineHeight: 1.6 },
    body2: { fontWeight: 400, lineHeight: 1.5 },
    button: { fontWeight: 600, textTransform: 'none' },
    caption: { fontWeight: 400 },
    overline: { fontWeight: 500, letterSpacing: '0.08em' },
  },

  shape: {
    borderRadius: shape.borderRadius,
  },

  components: {
    // Keyboard focus ring (`designTokens.focusRing`, from the design system's `tokens/base.css`).
    // ButtonBase resets `outline: 0` and signals focus with a ripple instead, but most controls
    // here set `disableRipple`, so keyboard users saw no focus at all. `&:focus-visible` outranks
    // ButtonBase's own reset. It relies on the browser's :focus-visible heuristic to stay quiet on
    // mouse clicks — that part is per spec, not verified in an automated browser.
    MuiButtonBase: {
      styleOverrides: {
        root: {
          '&:focus-visible': {
            outline: `${focusRing.width}px solid ${focusRing.color}`,
            outlineOffset: focusRing.offset,
          },
        },
      },
    },
    // 🔒 A focused input smaller than 16px makes iOS Safari zoom the whole page in, and the user has
    // to pinch back out — worse than small text. `site.css` pins inputs to 16px below its 767px
    // cutoff for exactly this reason; `down('tablet')` is that same cutoff.
    //
    // Autofill paints the input in the browser's own yellow or blue, a square inside the field's
    // rounded edge, and changes the text colour. It is painted over with the field's own background
    // and text colour: white and the default text unless the field says otherwise through
    // `--wg-field-bg` / `--wg-field-fg`, as one on a tinted fill does. The doubled `&&` outranks
    // OutlinedInput's and FilledInput's own autofill rule, blue with white text, which comes after this
    // and is meant for dark mode only: with no `colorSchemeSelector`, MUI's dark selector is `&`, so in
    // this light-only theme it always applies.
    MuiInputBase: {
      styleOverrides: {
        input: ({ theme: t }) => ({
          [t.breakpoints.down('tablet')]: { fontSize: IOS_NO_ZOOM_INPUT_PX },
          [AUTOFILLED]: {
            WebkitTextFillColor: `var(--wg-field-fg, ${color.fg.neutral.default})`,
            caretColor: `var(--wg-field-fg, ${color.fg.neutral.default})`,
            WebkitBoxShadow: `0 0 0 100px var(--wg-field-bg, ${color.bg.neutral.default}) inset`,
            boxShadow: `0 0 0 100px var(--wg-field-bg, ${color.bg.neutral.default}) inset`,
            borderRadius: 'inherit',
            transition: 'background-color 9999s ease-out 0s',
          },
        }),
      },
    },
    // A small outlined field is 40px tall, under the 44px a fingertip needs. On a phone's width, or a
    // touch screen of any width (a phone held sideways is as wide as a tablet), it grows to 44px, 10.5px
    // above and below its 23px line, and its label waits 2px lower to stay centred. A multiline one is
    // taller already; a field that sets its own padding or height keeps it.
    MuiOutlinedInput: {
      styleOverrides: {
        input: {
          variants: [
            {
              props: ({ ownerState }) =>
                ownerState.size === 'small' && !ownerState.multiline,
              style: {
                [TOUCH_FIELD_MEDIA]: { paddingTop: 10.5, paddingBottom: 10.5 },
              },
            },
          ],
        },
      },
    },
    MuiInputLabel: {
      styleOverrides: {
        root: {
          variants: [
            {
              props: ({ ownerState }) =>
                ownerState.variant === 'outlined' &&
                ownerState.size === 'small' &&
                !ownerState.shrink,
              style: {
                [TOUCH_FIELD_MEDIA]: {
                  transform: 'translate(14px, 11px) scale(1)',
                },
              },
            },
          ],
        },
      },
    },
    MuiButton: {
      styleOverrides: {
        root: {
          borderRadius: '100px', // M3 full-pill
          minHeight: 40,
          paddingInline: '24px',
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: { borderRadius: '8px', fontWeight: 500 },
      },
    },
    MuiCard: {
      styleOverrides: {
        root: { borderRadius: '12px' },
      },
    },
    MuiPaper: {
      // Every surface MUI draws on a Paper — dialogs, popovers, menus, select lists, drawers, cards —
      // is solid white in the design. A surface that should let the map show through sets its own
      // translucent background and backdrop-filter where it is drawn.
      styleOverrides: {
        root: {
          backgroundImage: 'none',
          backgroundColor: color.bg.neutral.default,
        },
      },
    },
    MuiTooltip: {
      styleOverrides: {
        tooltip: { borderRadius: '8px' },
      },
    },

    // ── Floating-layer rules (designer, 2026-09-17) ─────────────────────────
    // The design system's shadows are warm — orange at 10–20% alpha. Over a white card that is
    // almost invisible, so a floating layer cannot rely on elevation alone to show its edge. The
    // two rules below are the compensation, and they are set here rather than per component so a
    // new menu or dialog inherits them instead of re-inventing them.

    // Anything with a scrim dims the page behind it at a fixed 45%.
    MuiBackdrop: {
      styleOverrides: {
        root: {
          backgroundColor: designExtensions.overlay.scrim,
          '&.MuiBackdrop-invisible': { backgroundColor: 'transparent' },
        },
      },
    },

    // A dialog then takes `shadow.lg` (DLG-101), not MUI's grey elevation shadow, and so does a
    // drawer; one that sets its own shadow in `sx` keeps it.
    MuiDialog: {
      styleOverrides: {
        paper: { boxShadow: designExtensions.overlay.shadow },
      },
    },
    MuiDrawer: {
      styleOverrides: {
        paper: { boxShadow: designExtensions.overlay.shadow },
      },
    },

    // Overlays with NO scrim draw their own hairline instead.
    MuiPopover: {
      styleOverrides: {
        paper: {
          backgroundImage: 'none',
          border: designExtensions.overlay.border,
          boxShadow: designExtensions.overlay.shadow,
        },
      },
    },
    MuiMenu: {
      styleOverrides: {
        paper: {
          backgroundImage: 'none',
          border: designExtensions.overlay.border,
          boxShadow: designExtensions.overlay.shadow,
        },
      },
    },
  },
});

export function getRescueColorScheme(themeValue: Pick<CssVarsTheme, 'rescue'>) {
  return themeValue.rescue;
}

// Named aliases kept for any existing imports
export const lightTheme = theme;
export const darkTheme = theme;
