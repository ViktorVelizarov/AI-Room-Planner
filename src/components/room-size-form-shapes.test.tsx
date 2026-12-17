// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoomSizeForm } from "./room-size-form";

// The shape of the room (US-30), in the room size step; the sizes themselves are in room-size-form.test.tsx.

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const setup = () => {
  const onConfirm = vi.fn();
  render(<RoomSizeForm onBack={vi.fn()} onConfirm={onConfirm} />);
  const user = userEvent.setup();
  const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
  /** Replaces what is in a field in one go, like pasting. */
  const enter = async (label: string, value: string) => {
    const input = field(label);
    await user.clear(input);
    if (value) {
      await user.click(input);
      await user.paste(value);
    }
  };
  const outline = () => screen.getByRole("img", { name: /Top-down outline/ });
  const continueButton = () => screen.getByRole("button", { name: "Continue" });
  return { user, onConfirm, field, enter, outline, continueButton };
};

const shapeOption = (name: string) => screen.getByRole("radio", { name }) as HTMLInputElement;
const wallField = (letter: string) => screen.getByLabelText(`Wall ${letter} (m)`) as HTMLInputElement;
/** What a screen reader reads with a field: its hint, and its message if it has one. */
const describedBy = (input: HTMLInputElement) =>
  (input.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent);

describe("RoomSizeForm: the shape of the room", () => {
  it("offers the usual shapes, and starts with a rectangle, which has no walls to type", () => {
    setup();

    const options = screen.getAllByRole("radio").map((option) => option.closest("label")?.textContent);
    expect(options).toEqual(["Rectangle", "L-shape", "T-shape", "U-shape", "Angled corner"]);
    expect(shapeOption("Rectangle").checked).toBe(true);
    expect(screen.queryByLabelText(/^Wall /)).toBeNull();
    expect(screen.getByRole("group", { name: "Shape of the room" })).toBeTruthy();
  });

  it("asks for the walls of the shape that is chosen, which start fitting the room as it is, each with where it is", async () => {
    const { user, outline } = setup();

    await user.click(shapeOption("L-shape"));

    expect(shapeOption("L-shape").checked).toBe(true);
    expect(screen.getByRole("group", { name: "Walls of the L-shape" })).toBeTruthy();
    expect([wallField("B").value, wallField("C").value]).toEqual(["2", "1.6"]);
    expect(describedBy(wallField("B"))).toEqual(["Inner wall, along the length"]);
    expect(outline().getAttribute("aria-label")).toBe(
      "Top-down outline of the room: L-shape, 4 metres wide and 5 metres long overall. Going round from the back left corner, the walls are A 2.4 m, B 2 m, C 1.6 m, D 3 m, E 4 m and F 5 m.",
    );
    expect(screen.getByText("Seen from above, 4 × 5 m overall, 16.8 m² of floor. Ceiling height 2.5 m.")).toBeTruthy();
  });

  it("puts the walls between the length and the height, in the order of their letters", async () => {
    const { user } = setup();
    await user.click(shapeOption("T-shape"));

    const labels = screen.getAllByRole("textbox").map((input) => (input as HTMLInputElement).labels?.[0]?.textContent);
    expect(labels).toEqual(["Width (m)", "Length (m)", "Wall B (m)", "Wall C (m)", "Wall E (m)", "Height (m)"]);
  });

  it("draws the outline through the corners of the shape, at the scale of the rectangle the room fits in", async () => {
    const { user, outline } = setup();
    await user.click(shapeOption("L-shape"));

    // 4 x 5 m drawn 128 x 160 units from (96, 40), 32 units to a metre; the missing corner is 1.6 m wide and 2 m deep.
    const path = outline().querySelector("path")!.getAttribute("d")!;
    const numbers = path.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const expected = [96, 40, 172.8, 40, 172.8, 104, 224, 104, 224, 200, 96, 200];
    expect(path.startsWith("M ") && path.endsWith(" Z")).toBe(true);
    expect(numbers).toHaveLength(expected.length);
    numbers.forEach((value, index) => expect(value, `${index}`).toBeCloseTo(expected[index], 6));
  });

  it("labels every wall of the outline with its letter and its length", async () => {
    const { user, outline } = setup();
    await user.click(shapeOption("U-shape"));

    const labels = [...outline().querySelectorAll("text")].map((text) => text.textContent);
    expect(labels).toEqual(["A 1.2 m", "B 2 m", "C 1.6 m", "D 2 m", "E 1.2 m", "F 5 m", "G 4 m", "H 5 m"]);
  });

  it("hands over the shape with the walls that were typed, as numbers", async () => {
    const { user, onConfirm, enter, continueButton } = setup();
    await user.click(shapeOption("L-shape"));
    await enter("Width (m)", "6");
    await enter("Wall B (m)", "1,5");
    await enter("Wall C (m)", "2.25");

    await user.click(continueButton());

    expect(onConfirm).toHaveBeenCalledWith({ width_m: 6, length_m: 5, height_m: 2.5, shape: { kind: "l_shape", walls_m: { b: 1.5, c: 2.25 } } });
  });

  it("hands over a rectangle without a shape, also after another shape was tried", async () => {
    const { user, onConfirm, continueButton } = setup();
    await user.click(shapeOption("U-shape"));
    await user.click(shapeOption("Rectangle"));

    await user.click(continueButton());

    expect(onConfirm).toHaveBeenCalledWith({ width_m: 4, length_m: 5, height_m: 2.5 });
  });

  it("keeps the walls of a shape that was left, for when it is chosen again", async () => {
    const { user, enter } = setup();
    await user.click(shapeOption("L-shape"));
    await enter("Wall B (m)", "3.3");
    await user.click(shapeOption("Angled corner"));
    expect([wallField("A").value, wallField("C").value]).toEqual(["2.6", "3.6"]);

    await user.click(shapeOption("L-shape"));

    expect(wallField("B").value).toBe("3.3");
  });

  it("starts a shape that is chosen for the first time with walls that fit the size typed, not the size it started with", async () => {
    const { user, enter } = setup();
    await enter("Width (m)", "10");
    await enter("Length (m)", "8");

    await user.click(shapeOption("U-shape"));

    expect([wallField("A").value, wallField("B").value, wallField("C").value]).toEqual(["3", "3.2", "4"]);
  });

  it("starts a new shape from the width typed, also while the outline still shows a wider room", async () => {
    const { user, enter, outline } = setup();
    await user.click(shapeOption("L-shape"));
    await enter("Wall C (m)", "3.5");
    // Wall C does not fit a room 3 m wide, so the outline stays 4 m wide.
    await enter("Width (m)", "3");
    expect(outline().getAttribute("aria-label")).toContain("4 metres wide");

    await user.click(shapeOption("U-shape"));

    expect([wallField("A").value, wallField("C").value]).toEqual(["0.9", "1.2"]);
  });

  it("says when a wall is too long for the room, at that wall, and how long it may be, and does not continue", async () => {
    const { user, onConfirm, enter, continueButton } = setup();
    await user.click(shapeOption("L-shape"));
    await enter("Wall C (m)", "4");

    await user.click(continueButton());

    expect(onConfirm).not.toHaveBeenCalled();
    expect(wallField("C").getAttribute("aria-invalid")).toBe("true");
    expect(describedBy(wallField("C"))).toEqual(["Inner wall, across the width", "Wall C must be at most 3.9 m, because the room is 4 m wide."]);
    expect(document.activeElement).toBe(wallField("C"));
  });

  it("takes the message away when the room is made wide enough for the wall, and then continues", async () => {
    const { user, onConfirm, enter, continueButton } = setup();
    await user.click(shapeOption("L-shape"));
    await enter("Wall C (m)", "4");
    await user.click(continueButton());

    await enter("Width (m)", "5");

    expect(screen.queryByText(/Wall C must be/)).toBeNull();
    await user.click(continueButton());
    expect(onConfirm).toHaveBeenCalledWith({ width_m: 5, length_m: 5, height_m: 2.5, shape: { kind: "l_shape", walls_m: { b: 2, c: 4 } } });
  });

  it.each([
    ["", "Enter the length of wall B in metres."],
    ["abc", "Wall B must be a number, for example 1.5."],
    ["0", "Wall B must be between 0.1 and 20 m."],
  ])("says what is wrong with a wall of %j, once the user has left it", async (value, message) => {
    const { user, enter } = setup();
    await user.click(shapeOption("L-shape"));
    await enter("Wall B (m)", value);
    expect(screen.queryByText(message)).toBeNull();

    await user.tab();

    expect(screen.getByText(message)).toBeTruthy();
  });

  it("focuses the first field that is wrong, in the order of the page: a wall before the height", async () => {
    const { user, enter, field, continueButton } = setup();
    await user.click(shapeOption("T-shape"));
    await enter("Wall E (m)", "x");
    await enter("Height (m)", "9");

    await user.click(continueButton());

    expect(document.activeElement).toBe(wallField("E"));
    expect(field("Height (m)").getAttribute("aria-invalid")).toBe("true");
  });

  it("keeps drawing the last room that can be, while the walls typed do not fit", async () => {
    const { user, enter, outline } = setup();
    await user.click(shapeOption("L-shape"));
    const before = outline().getAttribute("aria-label");

    await enter("Wall C (m)", "4.5");
    expect(outline().getAttribute("aria-label")).toBe(before);

    await enter("Wall C (m)", "1");
    expect(outline().getAttribute("aria-label")).toContain("C 1 m");
  });

  it("follows a new height while neither the walls typed nor the walls drawn fit the size, since the height does not change the floor", async () => {
    const { user, enter, outline } = setup();
    await user.click(shapeOption("L-shape"));
    await enter("Wall C (m)", "3.5");
    // Wall C of 3.5 m fitted a room 4 m wide, and fits no room 3 m wide: the outline stays the room 4 m wide.
    await enter("Width (m)", "3");
    expect(outline().getAttribute("aria-label")).toContain("4 metres wide");

    await enter("Height (m)", "3");

    expect(screen.getByText(/Ceiling height 3 m\./)).toBeTruthy();
  });

  it("follows a new width with the walls that were drawn, while a wall holds something unusable", async () => {
    const { user, enter, outline } = setup();
    await user.click(shapeOption("L-shape"));
    await enter("Wall B (m)", "abc");

    await enter("Width (m)", "6");

    expect(outline().getAttribute("aria-label")).toContain("6 metres wide and 5 metres long overall");
    expect(outline().getAttribute("aria-label")).toContain("B 2 m");
  });

  it("can be chosen with the keyboard, as a group of options", async () => {
    // user-event finds the other options of the group with CSS.escape, which jsdom does not have; a browser does.
    vi.stubGlobal("CSS", { escape: (value: string) => value.replace(/([^\w-])/g, "\\$1") });
    const { user } = setup();
    shapeOption("Rectangle").focus();

    await user.keyboard("{ArrowRight}");

    expect(shapeOption("L-shape").checked).toBe(true);
    expect(document.activeElement).toBe(shapeOption("L-shape"));
  });

  it("keeps the focus in a field when Continue or Back is pressed, so that a message that appears cannot push the button away from the click", async () => {
    const { user, enter } = setup();
    await user.click(shapeOption("L-shape"));
    await enter("Wall C (m)", "4.5");

    expect(fireEvent.mouseDown(screen.getByRole("button", { name: "Continue" }))).toBe(false);
    expect(fireEvent.mouseDown(screen.getByRole("button", { name: "Back" }))).toBe(false);
    expect(document.activeElement).toBe(wallField("C"));
  });

  it("shows the message of a wall that Continue moves the focus to, also when the user has not been in it", async () => {
    // The width makes wall C too long, while the focus is in the width; Continue moves it to wall C, and leaving the width
    // in the same event must not take away the message that Continue shows.
    const { user, enter, continueButton } = setup();
    await user.click(shapeOption("L-shape"));
    await enter("Width (m)", "1.5");

    await user.click(continueButton());

    expect(document.activeElement).toBe(wallField("C"));
    expect(wallField("C").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Wall C must be at most 1.4 m, because the room is 1.5 m wide.")).toBeTruthy();
  });

  it("starts with the shape it is given, with its walls", () => {
    render(
      <RoomSizeForm
        initial={{ width_m: 6, length_m: 5, height_m: 2.6, shape: { kind: "angled_corner", walls_m: { a: 4.5, c: 3.25 } } }}
        onBack={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    expect(shapeOption("Angled corner").checked).toBe(true);
    expect([wallField("A").value, wallField("C").value]).toEqual(["4.5", "3.25"]);
    expect(screen.getByRole("img", { name: /Angled corner, 6 metres wide/ })).toBeTruthy();
  });
});
