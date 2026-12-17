import { z } from "zod";
import { FURNITURE_LABELS, furnitureItemSchema } from "../shared/furniture";

/**
 * What the model says for something that matches none of the supported types, so one
 * unsupported item (a TV, a plant) does not make the whole answer invalid. These items are
 * dropped before a result is returned.
 */
export const UNSUPPORTED_LABEL = "other";

const DETECTED_LABELS = [...FURNITURE_LABELS, UNSUPPORTED_LABEL] as const;

const detectedItemSchema = furnitureItemSchema.extend({
  label: z.enum(DETECTED_LABELS),
});

export type DetectedItem = z.infer<typeof detectedItemSchema>;

/** The shape of the model's whole answer. */
export const detectionResponseSchema = z.object({
  items: z.array(detectedItemSchema),
});

/**
 * Limits that Claude's structured outputs do not accept in a schema. The sizes of an item are limited
 * (0.1 to 1000 cm), but that is checked on the answer when it arrives (`parseDetection`), not in what Claude is sent.
 */
const LIMITS_CLAUDE_DOES_NOT_ACCEPT = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength"];

export function withoutLimits<T>(node: T): T {
  if (Array.isArray(node)) return node.map(withoutLimits) as T;
  if (typeof node !== "object" || node === null) return node;
  const entries = Object.entries(node).filter(([key]) => !LIMITS_CLAUDE_DOES_NOT_ACCEPT.includes(key));
  return Object.fromEntries(entries.map(([key, value]) => [key, withoutLimits(value)])) as T;
}

/** The same schema as plain JSON Schema, for the `output_config.format` of the request to Claude. */
export function detectionJsonSchema() {
  const schema = z.toJSONSchema(detectionResponseSchema);
  delete schema.$schema;
  return withoutLimits(schema);
}
