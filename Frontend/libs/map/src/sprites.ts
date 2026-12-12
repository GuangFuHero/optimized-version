// SPDX-License-Identifier: GPL-3.0-only
// The styles name their sprites `/assets/sprites/v4/<name>`; tangram appends `.json` or `.png`, and `@2x` first on dense screens.
const SPRITE_URL = /\/assets\/sprites\/v4\/(light|dark)(@2x)?\.(json|png)$/;

const files = {
  'light.json': new URL('./sprites/light.json', import.meta.url).href,
  'light.png': new URL('./sprites/light.png', import.meta.url).href,
  'light@2x.json': new URL('./sprites/light@2x.json', import.meta.url).href,
  'light@2x.png': new URL('./sprites/light@2x.png', import.meta.url).href,
  'dark.json': new URL('./sprites/dark.json', import.meta.url).href,
  'dark.png': new URL('./sprites/dark.png', import.meta.url).href,
  'dark@2x.json': new URL('./sprites/dark@2x.json', import.meta.url).href,
  'dark@2x.png': new URL('./sprites/dark@2x.png', import.meta.url).href,
};

/** The bundled file a sprite URL asks for, or `undefined` for any other URL. */
export function bundledSprite(url: string): string | undefined {
  const match = SPRITE_URL.exec(new URL(url, 'http://localhost').pathname);
  return match
    ? files[`${match[1]}${match[2] ?? ''}.${match[3]}` as keyof typeof files]
    : undefined;
}

/** A `fetch` that answers sprite URLs from the bundled files and passes every other URL through. */
export function fetchWithSprites(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  return fetch(
    typeof input === 'string' ? (bundledSprite(input) ?? input) : input,
    init,
  );
}
