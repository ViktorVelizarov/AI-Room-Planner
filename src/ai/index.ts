// AI module: furniture detection (Claude) and layout generation (Gemini).
// Server-side only. Must not import anything from ../viewer.
export { DetectionError, detectFurniture } from "./detect";
export { LayoutError, LayoutOverlapError, RoomTooFullError, generateLayout } from "./layout";
export { generateLayouts, type StyleFailure, type StyleOutcome } from "./layouts";
export { AiTimeoutError, MissingApiKeyError } from "./errors";
export { generateWithClaude } from "./claude";
export { generateLayoutWithGemini } from "./gemini";
export type {
  DetectionImage,
  DetectionResult,
  GenerateFn,
  GenerateLayoutFn,
  LayoutOptions,
  LayoutRequest,
  LayoutResult,
  ModelAnswer,
  TokenUsage,
} from "./types";
