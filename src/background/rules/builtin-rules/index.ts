// Aggregated built-in site translation rules (v1 ported web rules + curated category overrides).
import { academicRules } from "./academic";
import { ai_productivityRules } from "./ai-productivity";
import { commerceRules } from "./commerce";
import { developerRules } from "./developer";
import { newsRules } from "./news";
import { portedWebRules } from "./ported-web";
import { searchRules } from "./search";
import { socialRules } from "./social";
import { videoRules } from "./video";

export const generatedRules = [
  ...portedWebRules,
  ...academicRules,
  ...ai_productivityRules,
  ...commerceRules,
  ...developerRules,
  ...newsRules,
  ...searchRules,
  ...socialRules,
  ...videoRules,
] as const;

export { portedWebRules };
