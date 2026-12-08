// SPDX-License-Identifier: GPL-3.0-only

// The words of the notice for a browser without WebGL 2.
export const NO_WEBGL2_WORDING = {
  message: '這個瀏覽器無法顯示地圖（需要 WebGL 2）。',
  listLink: '改看列表',
};

export const supportsWebGL2 = () =>
  Boolean(document.createElement('canvas').getContext('webgl2'));
