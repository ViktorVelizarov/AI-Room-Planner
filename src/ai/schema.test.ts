import { describe, expect, it } from "vitest";
import { FURNITURE_LABELS, MATERIALS } from "../shared/furniture";
import { UNSUPPORTED_LABEL, detectionJsonSchema } from "./schema";

// Keywords that Claude's structured outputs accept (the numeric and string limits, `minimum`, `maxLength` and the like, are not among them).
const SUPPORTED_KEYWORDS = new Set([
  "$defs", "$ref", "type", "format", "title", "description", "enum", "const",
  "items", "anyOf", "allOf", "properties", "additionalProperties", "required",
]);

/** Paths of every keyword in a schema that Claude does not support. */
function unsupportedKeywords(schema: unknown, path = "$"): string[] {
  if (typeof schema !== "object" || schema === null) return [];
  const found: string[] = [];
  for (const [key, value] of Object.entries(schema)) {
    if (!SUPPORTED_KEYWORDS.has(key)) {
      found.push(`${path}.${key}`);
    } else if (key === "properties") {
      for (const [name, sub] of Object.entries(value as object)) {
        found.push(...unsupportedKeywords(sub, `${path}.properties.${name}`));
      }
    } else if (key === "anyOf" || key === "allOf") {
      (value as unknown[]).forEach((sub, i) =>
        found.push(...unsupportedKeywords(sub, `${path}.${key}[${i}]`)),
      );
    } else if (key === "items" || key === "additionalProperties" || key === "$defs") {
      found.push(...unsupportedKeywords(value, `${path}.${key}`));
    }
  }
  return found;
}

type ItemSchema = {
  required: string[];
  additionalProperties?: boolean;
  properties: Record<string, { type?: string; enum?: string[] }>;
};

describe("detectionJsonSchema", () => {
  const schema = detectionJsonSchema();
  const item = (schema as unknown as { properties: { items: { items: ItemSchema } } })
    .properties.items.items;

  it("only uses keywords that Claude supports", () => {
    expect(unsupportedKeywords(schema)).toEqual([]);
  });

  it("closes every object to other fields, which Claude requires of all of them", () => {
    expect(schema).toMatchObject({ additionalProperties: false });
    expect(item.additionalProperties).toBe(false);
  });

  it("requires every field of an item", () => {
    expect(item.required).toEqual(
      expect.arrayContaining(["label", "width_cm", "depth_cm", "height_cm", "color", "material"]),
    );
  });

  it("offers the 15 supported labels plus 'other'", () => {
    expect(item.properties.label.enum).toEqual([...FURNITURE_LABELS, UNSUPPORTED_LABEL]);
    expect(FURNITURE_LABELS).toHaveLength(15);
  });

  it("limits the material to the known list", () => {
    expect(item.properties.material.enum).toEqual([...MATERIALS]);
  });

  it("leaves the limits of the sizes out, since Claude does not accept them: they are checked on the answer instead", () => {
    for (const field of ["width_cm", "depth_cm", "height_cm"]) {
      expect(item.properties[field]).toEqual({ type: "number" });
    }
  });
});
