/**
 * Rendering now lives in `@simulab/render`, where `drawFrame` is a registry
 * lookup rather than a switch on `hint.kind`. Importing that module registers
 * the four built-in renderers and installs the sink that picks up any renderer
 * a plugin ships.
 *
 * Re-exported here so the components keep one import path.
 */

export {
  drawFrame,
  identityCamera,
  markerFor,
  pickEntity,
  registerRenderer,
  renderers,
  requiredComponents,
  type Camera,
  type Marker,
  type NumericArray,
  type RenderFrame,
  type Renderer,
} from '@simulab/render';
