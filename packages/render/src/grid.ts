/**
 * Lattice renderer.
 *
 * Goes through ImageData: one `putImageData` blits 100k cells far faster than
 * 100k sprite draws would. The intermediate canvas is cached, because
 * allocating a megabyte per frame is not a rendering strategy.
 */

import type { GridHint } from '@simulab/engine';
import { fit, hexToRgb, toCanvas, type Camera, type Marker, type RenderFrame, type Renderer } from './types';

let image: ImageData | null = null;
let buffer: HTMLCanvasElement | null = null;
let bufferCtx: CanvasRenderingContext2D | null = null;
let key = '';

export const gridRenderer: Renderer<GridHint> = {
  kind: 'grid',

  components: (hint) => [hint.colorBy],

  draw(ctx, frame, hint, cam) {
    const { width, height, colorBy, palette } = hint;
    const values = frame.data[colorBy];
    if (!values) return;

    const k = `${width}x${height}`;
    if (!image || key !== k) {
      image = new ImageData(width, height);
      buffer = document.createElement('canvas');
      buffer.width = width;
      buffer.height = height;
      bufferCtx = buffer.getContext('2d');
      key = k;
    }
    if (!buffer || !bufferCtx) return;

    const rgb = palette.map(hexToRgb);
    const px = image.data;
    for (let i = 0; i < width * height; i++) {
      const c = rgb[values[i]] ?? rgb[0];
      const o = i * 4;
      px[o] = c[0];
      px[o + 1] = c[1];
      px[o + 2] = c[2];
      px[o + 3] = 255;
    }

    const { scale, ox, oy } = fit(ctx.canvas, width, height, cam);
    bufferCtx.putImageData(image, 0, 0);
    // Smoothing off, so cells stay crisp squares rather than blurred blobs.
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(buffer, ox, oy, width * scale, height * scale);
    ctx.imageSmoothingEnabled = true;
  },

  pick(canvas, _frame, hint, cam, clientX, clientY) {
    const { px, py } = toCanvas(canvas, clientX, clientY);
    const { scale, ox, oy } = fit(canvas, hint.width, hint.height, cam);
    const gx = Math.floor((px - ox) / scale);
    const gy = Math.floor((py - oy) / scale);
    if (gx < 0 || gy < 0 || gx >= hint.width || gy >= hint.height) return -1;
    return gy * hint.width + gx;
  },

  marker(canvas, _frame, hint, cam, entity): Marker | null {
    if (entity < 0 || entity >= hint.width * hint.height) return null;
    const { scale, ox, oy } = fit(canvas, hint.width, hint.height, cam);
    return {
      x: ox + ((entity % hint.width) + 0.5) * scale,
      y: oy + (Math.floor(entity / hint.width) + 0.5) * scale,
      r: Math.max(4, scale * 0.8),
    };
  },
};

/** Re-exported so a plugin can reset the cache in a test. */
export function resetGridCache(): void {
  image = null;
  buffer = null;
  bufferCtx = null;
  key = '';
}

export type { Camera, RenderFrame };
