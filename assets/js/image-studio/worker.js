/** Image Studio worker: runs the pixel adjustments off the main thread. */
import { applyLook } from "./pixels.js";

self.onmessage = (e) => {
  const { id, buffer, w, h, look } = e.data;
  try {
    applyLook(new Uint8ClampedArray(buffer), w, h, look);
    self.postMessage({ id, buffer }, [buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
