// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_OPENINGS, type Opening } from "../shared/openings";
import type { Room } from "../shared/room-shape";
import { RoomSizeForm } from "./room-size-form";

// The doors and windows of the room (US-31), in the room size step; the sizes are in room-size-form.test.tsx and the
// shapes in room-size-form-shapes.test.tsx.

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const setup = (initial?: Room) => {
  const onConfirm = vi.fn();
  render(<RoomSizeForm initial={initial} onBack={vi.fn()} onConfirm={onConfirm} />);
  const user = userEvent.setup();
  /** The group of a door or a window, and its fields: "Wall", "From the left end (m)" and "Width (m)". */
  const opening = (name: string) => screen.getByRole("group", { name });
  const fieldOf = (name: string, label: string) => within(opening(name)).getByLabelText(label) as HTMLInputElement & HTMLSelectElement;
  /** Replaces what is in a field of a door or a window in one go, like pasting, and leaves it. */
  const enter = async (name: string, label: string, value: string) => {
    const input = fieldOf(name, label);
    await user.clear(input);
    if (value) {
      await user.click(input);
      await user.paste(value);
    }
    await user.tab();
  };
  const add = (kind: "door" | "window") => user.click(screen.getByRole("button", { name: `Add a ${kind}` }));
  const outline = () => screen.getByRole("img", { name: /Top-down outline/ });
  const continueButton = () => screen.getByRole("button", { name: "Continue" });
  /** What the field says is wrong with it, if anything. */
  const messageOf = (input: HTMLElement) =>
    (input.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .filter((id) => id.endsWith("-error"))
      .map((id) => document.getElementById(id)?.textContent)
      .join("");
  return { user, onConfirm, opening, fieldOf, enter, add, outline, continueButton, messageOf };
};

const shapeOption = (name: string) => screen.getByRole("radio", { name }) as HTMLInputElement;
const door = (wall: Opening["wall"], offset_m: number, width_m = 0.9): Opening => ({ kind: "door", wall, offset_m, width_m });
const window_ = (wall: Opening["wall"], offset_m: number, width_m = 1.2): Opening => ({ kind: "window", wall, offset_m, width_m });

describe("RoomSizeForm: the doors and windows of the room", () => {
  it("starts with none, in a group of its own that says what they are for and how they are measured", () => {
    setup();

    const group = screen.getByRole("group", { name: "Doors and windows" });
    expect(group.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(group.getAttribute("aria-describedby")!)?.textContent).toMatch(
      /keeps the floor in front of each door clear and does not block the windows.*from the left end of that wall as you face the wall from inside the room/,
    );
    expect(screen.queryByRole("group", { name: /^(Door|Window) \d/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Add a door" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a window" })).toBeTruthy();
  });

  it("adds a door in the middle of the front wall and a window in the middle of the back wall, at the usual widths", async () => {
    const { add, fieldOf } = setup();

    await add("door");
    await add("window");

    expect([fieldOf("Door 1", "Wall").value, fieldOf("Door 1", "From the left end (m)").value, fieldOf("Door 1", "Width (m)").value]).toEqual(["c", "1.55", "0.9"]);
    expect([fieldOf("Window 1", "Wall").value, fieldOf("Window 1", "From the left end (m)").value, fieldOf("Window 1", "Width (m)").value]).toEqual(["a", "1.4", "1.2"]);
  });

  it("puts the focus on the wall of the one that is added, and says that it was added", async () => {
    const { add, fieldOf } = setup();

    await add("door");

    expect(document.activeElement).toBe(fieldOf("Door 1", "Wall"));
    expect(screen.getByRole("status").textContent).toBe("Door 1 added, in wall C.");
  });

  it("lists the walls of the room to choose from, with where each one is and how long", async () => {
    const { user, add, fieldOf } = setup();
    await add("door");

    const options = within(fieldOf("Door 1", "Wall"))
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual(["Choose a wall", "Wall A (back, 4 m)", "Wall B (right, 5 m)", "Wall C (front, 4 m)", "Wall D (left, 5 m)"]);

    await user.click(shapeOption("L-shape"));
    const shaped = within(fieldOf("Door 1", "Wall"))
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(shaped).toEqual(["Choose a wall", "Wall A (back, 2.4 m)", "Wall B (inner, 2 m)", "Wall C (inner, 1.6 m)", "Wall D (right, 3 m)", "Wall E (front, 4 m)", "Wall F (left, 5 m)"]);
  });

  it("draws them in the outline, which letters the walls of a rectangle once it has doors or windows, and says where they are", async () => {
    const { add, outline } = setup();
    expect(outline().getAttribute("aria-label")).toBe("Top-down outline of the room, 4 metres wide and 5 metres long");

    await add("door");
    await add("window");

    expect(outline().getAttribute("aria-label")).toBe(
      "Top-down outline of the room, 4 metres wide and 5 metres long. Going round from the back left corner, the walls are A 4 m, B 5 m, C 4 m and D 5 m. Door 1 is in wall C, 1.55 m from its left end, 0.9 m wide. Window 1 is in wall A, 1.4 m from its left end, 1.2 m wide.",
    );
    const drawn = [...outline().querySelectorAll("[data-opening]")].map((each) => [each.getAttribute("data-opening"), each.textContent]);
    expect(drawn).toEqual([
      ["Door 1", "D1"],
      ["Window 1", "W1"],
    ]);
    // A door has the floor in front of it that is kept clear, dashed; a window has none.
    expect(outline().querySelector('[data-opening="Door 1"] polygon')?.getAttribute("stroke-dasharray")).toBe("3 2");
    expect(outline().querySelector('[data-opening="Window 1"] polygon')).toBeNull();
    expect(screen.getByText(/Doors are brown, with the floor that is kept clear in front of them dashed, and windows blue\./)).toBeTruthy();
  });

  it("hands over the doors and windows with the room, as numbers, in their order", async () => {
    const { user, add, enter, fieldOf, onConfirm, continueButton } = setup();
    await add("window");
    await add("door");
    await user.selectOptions(fieldOf("Door 1", "Wall"), "b");
    await enter("Door 1", "From the left end (m)", "0,3");
    await enter("Door 1", "Width (m)", "1");

    await user.click(continueButton());

    expect(onConfirm).toHaveBeenCalledWith({ width_m: 4, length_m: 5, height_m: 2.5, openings: [window_("a", 1.4), door("b", 0.3, 1)] });
  });

  it("hands over a room without doors and windows with no list at all, also after one was added and taken away", async () => {
    const { user, add, onConfirm, continueButton } = setup();
    await add("door");
    await user.click(screen.getByRole("button", { name: "Remove door 1" }));

    await user.click(continueButton());

    expect(onConfirm).toHaveBeenCalledWith({ width_m: 4, length_m: 5, height_m: 2.5 });
  });

  it("takes one away, numbers the others again, says so, and puts the focus on the button that adds one of its kind", async () => {
    const { user, add, fieldOf } = setup();
    await add("door");
    await add("door");
    await user.selectOptions(fieldOf("Door 2", "Wall"), "d");

    await user.click(screen.getByRole("button", { name: "Remove door 1" }));

    expect(screen.queryByRole("group", { name: "Door 2" })).toBeNull();
    expect(fieldOf("Door 1", "Wall").value).toBe("d");
    expect(screen.getByRole("status").textContent).toBe("Door 1 removed.");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a door" }));
  });

  it("puts a second one of a kind in a free part of the wall, or in another wall when that one is full", async () => {
    const { add, fieldOf, continueButton, user, onConfirm } = setup();
    await add("window");
    await add("window");
    await add("window");
    await add("window");

    expect(["Window 1", "Window 2", "Window 3", "Window 4"].map((name) => fieldOf(name, "Wall").value)).toEqual(["a", "a", "a", "b"]);
    await user.click(continueButton());
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("says when one goes past the end of its wall, at its distance, and how far it may start, and does not continue", async () => {
    const { user, add, enter, fieldOf, onConfirm, continueButton, messageOf } = setup();
    await add("door");

    await enter("Door 1", "From the left end (m)", "3.5");

    expect(messageOf(fieldOf("Door 1", "From the left end (m)"))).toBe("Door 1 goes past the end of wall C, which is 4 m long: it can start at most 3.1 m from the left end.");
    expect(fieldOf("Door 1", "From the left end (m)").getAttribute("aria-invalid")).toBe("true");
    await user.click(continueButton());
    expect(onConfirm).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(fieldOf("Door 1", "From the left end (m)"));
  });

  it("says what is wrong with a distance or a width that is empty, not a number or out of range", async () => {
    const { add, enter, fieldOf, messageOf } = setup();
    await add("door");
    await add("window");

    await enter("Door 1", "From the left end (m)", "");
    await enter("Door 1", "Width (m)", "0.3");
    await enter("Window 1", "From the left end (m)", "left");
    await enter("Window 1", "Width (m)", "");

    expect(messageOf(fieldOf("Door 1", "From the left end (m)"))).toBe("Enter how far door 1 is from the left end of the wall, in metres.");
    expect(messageOf(fieldOf("Door 1", "Width (m)"))).toBe("A door must be between 0.5 and 5 m wide.");
    expect(messageOf(fieldOf("Window 1", "From the left end (m)"))).toBe("The distance must be a number, for example 0.5.");
    expect(messageOf(fieldOf("Window 1", "Width (m)"))).toBe("Enter the width of window 1 in metres.");
  });

  it("says when one overlaps another in the same wall, at the later one", async () => {
    const { user, add, enter, fieldOf, messageOf, continueButton } = setup();
    await add("door");
    await add("window");
    await user.selectOptions(fieldOf("Window 1", "Wall"), "c");
    await enter("Window 1", "From the left end (m)", "2");

    expect(messageOf(fieldOf("Window 1", "From the left end (m)"))).toBe("Window 1 overlaps door 1 in wall C.");
    expect(messageOf(fieldOf("Door 1", "From the left end (m)"))).toBe("");
    await user.click(continueButton());
    expect(document.activeElement).toBe(fieldOf("Window 1", "From the left end (m)"));
  });

  it("tells whether one fits its wall by the size typed, and not while that size holds something unusable", async () => {
    const { user, add, enter, fieldOf, messageOf } = setup();
    await add("door");
    await enter("Door 1", "From the left end (m)", "3.5");
    expect(messageOf(fieldOf("Door 1", "From the left end (m)"))).toMatch(/^Door 1 goes past the end of wall C, which is 4 m long/);
    // The width of the room is the first field labelled so; the door has its own.
    const roomWidth = screen.getAllByLabelText("Width (m)")[0] as HTMLInputElement;
    const typeWidth = async (value: string) => {
      await user.clear(roomWidth);
      await user.click(roomWidth);
      await user.paste(value);
      await user.tab();
    };

    // The outline still draws a room 4 m wide, but the size is not known now, so neither is whether the door fits.
    await typeWidth("abc");
    expect(messageOf(fieldOf("Door 1", "From the left end (m)"))).toBe("");
    await typeWidth("5");
    expect(messageOf(fieldOf("Door 1", "From the left end (m)"))).toBe("");
    await typeWidth("4.2");
    expect(messageOf(fieldOf("Door 1", "From the left end (m)"))).toBe("Door 1 goes past the end of wall C, which is 4.2 m long: it can start at most 3.3 m from the left end.");
  });

  it("does not nag about one that has not been touched, until Continue is pressed", async () => {
    const { add, fieldOf, messageOf, user, continueButton } = setup();
    await add("door");
    fireEvent.change(fieldOf("Door 1", "Width (m)"), { target: { value: "9" } });

    expect(messageOf(fieldOf("Door 1", "Width (m)"))).toBe("");
    await user.click(continueButton());
    expect(messageOf(fieldOf("Door 1", "Width (m)"))).toBe("A door must be between 0.5 and 5 m wide.");
  });

  it("says at once when another shape leaves one past the end of its wall, and draws only those that fit", async () => {
    const { user, add, fieldOf, messageOf, outline } = setup();
    await add("window");
    await add("door");

    // Wall A of the L is 2.4 m long, and the window goes from 1.4 to 2.6 m along it.
    await user.click(shapeOption("L-shape"));

    expect(messageOf(fieldOf("Window 1", "From the left end (m)"))).toBe("Window 1 goes past the end of wall A, which is 2.4 m long: it can start at most 1.2 m from the left end.");
    expect([...outline().querySelectorAll("[data-opening]")].map((each) => each.getAttribute("data-opening"))).toEqual(["Door 1"]);
  });

  it("keeps one on its side of the room when another shape is chosen, at the same distance from the left end of the wall", async () => {
    const { user, add, fieldOf, enter } = setup();
    await add("door");
    await add("window");
    await user.selectOptions(fieldOf("Window 1", "Wall"), "d");
    await enter("Window 1", "From the left end (m)", "1");

    // The front wall of an L is wall E, and its left wall is wall F.
    await user.click(shapeOption("L-shape"));

    expect([fieldOf("Door 1", "Wall").value, fieldOf("Door 1", "From the left end (m)").value]).toEqual(["e", "1.55"]);
    expect([fieldOf("Window 1", "Wall").value, fieldOf("Window 1", "From the left end (m)").value]).toEqual(["f", "1"]);
    await user.click(shapeOption("Rectangle"));
    expect([fieldOf("Door 1", "Wall").value, fieldOf("Window 1", "Wall").value]).toEqual(["c", "d"]);
  });

  it("asks for a wall when the shape that is chosen has no wall of its letter, for one in a wall inside the room", async () => {
    const { user, add, fieldOf, messageOf, continueButton, onConfirm } = setup();
    await user.click(shapeOption("T-shape"));
    await add("door");
    // Wall F of the T is the left wall of its narrow part, inside the overall rectangle: it keeps its letter.
    await user.selectOptions(fieldOf("Door 1", "Wall"), "f");

    await user.click(shapeOption("Rectangle"));

    expect(fieldOf("Door 1", "Wall").value).toBe("");
    expect(messageOf(fieldOf("Door 1", "Wall"))).toBe("Choose the wall that door 1 is in.");
    await user.click(continueButton());
    expect(onConfirm).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(fieldOf("Door 1", "Wall"));
  });

  it("goes in the walls of a shape, and hands them over with it", async () => {
    const { user, add, fieldOf, onConfirm, continueButton } = setup();
    await user.click(shapeOption("L-shape"));
    await add("door");
    await user.selectOptions(fieldOf("Door 1", "Wall"), "b");
    await user.clear(fieldOf("Door 1", "From the left end (m)"));
    await user.paste("0.5");

    await user.click(continueButton());

    expect(onConfirm).toHaveBeenCalledWith({ width_m: 4, length_m: 5, height_m: 2.5, shape: { kind: "l_shape", walls_m: { b: 2, c: 1.6 } }, openings: [door("b", 0.5)] });
  });

  it("takes at most twelve, and then says so in place of the buttons", async () => {
    const { add } = setup();
    for (let count = 0; count < MAX_OPENINGS; count++) await add(count % 2 ? "door" : "window");

    expect(screen.queryByRole("button", { name: "Add a door" })).toBeNull();
    expect(screen.getByText("A room can have at most 12 doors and windows.")).toBeTruthy();
  });

  it("starts with the doors and windows it is given", () => {
    const { fieldOf, outline } = setup({ width_m: 5, length_m: 4, height_m: 2.6, openings: [door("d", 1), window_("b", 0.5, 2)] });

    expect([fieldOf("Door 1", "Wall").value, fieldOf("Door 1", "From the left end (m)").value]).toEqual(["d", "1"]);
    expect([fieldOf("Window 1", "Wall").value, fieldOf("Window 1", "Width (m)").value]).toEqual(["b", "2"]);
    expect(outline().getAttribute("aria-label")).toContain("Window 1 is in wall B, 0.5 m from its left end, 2 m wide.");
  });

  it("keeps the focus where it is when a button of the doors and windows is pressed, so that a message cannot push it away from the click", async () => {
    const { user, add } = setup();
    await add("door");
    await user.click(screen.getByLabelText("Height (m)"));

    expect(fireEvent.mouseDown(screen.getByRole("button", { name: "Add a window" }))).toBe(false);
    expect(fireEvent.mouseDown(screen.getByRole("button", { name: "Remove door 1" }))).toBe(false);
    expect(document.activeElement).toBe(screen.getByLabelText("Height (m)"));
  });
});
