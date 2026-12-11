import { init } from "./controller";
import { matchingSubtitleAdapters } from "./features/subtitle/adapters";
import { installEarlySubtitleCapture } from "./features/subtitle/capture-bridge";

const earlyPatterns = matchingSubtitleAdapters(window.location.href).flatMap(
  (adapter) => adapter.capturePatterns,
);
installEarlySubtitleCapture(earlyPatterns);

function bootstrap(): void {
  void init();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
} else {
  bootstrap();
}
