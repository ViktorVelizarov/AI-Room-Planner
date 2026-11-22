import { describe, expect, it } from "vitest";
import { FURNITURE_LABELS, MATERIALS } from "../shared/furniture";
import { buildDetectionPrompt } from "./prompt";

describe("buildDetectionPrompt", () => {
  it("lists every supported label and material", () => {
    const prompt = buildDetectionPrompt(1);

    for (const label of FURNITURE_LABELS) expect(prompt).toContain(label);
    for (const material of MATERIALS) expect(prompt).toContain(material);
  });

  it("does not mention several photos when there is one", () => {
    expect(buildDetectionPrompt(1)).not.toMatch(/photos of the same room/);
  });

  it("says the photos show one room and each piece is listed once, when there are several", () => {
    const prompt = buildDetectionPrompt(3);

    expect(prompt).toContain("You are given 3 photos of the same room");
    expect(prompt).toMatch(/list it only once/);
  });

  it("keeps the instructions on what to report after the note about several photos", () => {
    const prompt = buildDetectionPrompt(2);

    expect(prompt.indexOf("photos of the same room")).toBeLessThan(
      prompt.indexOf("Detect every piece of furniture"),
    );
  });
});
