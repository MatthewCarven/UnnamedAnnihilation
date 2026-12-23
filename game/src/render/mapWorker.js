// Paints map pictures off the main thread, so typing a seed never stutters. One job at a time:
// see `MapPicture` in mapPicture.js.

import { mapPicture } from './mapPaint.js';

onmessage = (e) => {
  const made = mapPicture(e.data);
  postMessage(made, [made.pixels.buffer]);
};
