import { reconstruct } from "./reconstruct.js";
self.onmessage = ({ data: { frames, options } }) => {
  try {
    const buffer = reconstruct(frames, options, (progress) =>
      self.postMessage({ progress }),
    );
    self.postMessage({ buffer }, [buffer]);
  } catch (error) {
    self.postMessage({
      errorCode:
        error?.reconstructionCode || "orbitReconstructionFailedSelectTheSource",
    });
  }
};
