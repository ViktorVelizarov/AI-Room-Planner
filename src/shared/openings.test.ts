import { describe, expect, it } from "vitest";
import type { Footprint, Point } from "./footprint";
import {
  DEFAULT_OPENING_WIDTH_M,
  DOOR_CLEAR_DEPTH_M,
  MAX_OPENINGS,
  countOpenings,
  describeOpenings,
  doorAreas,
  doorClearDepth,
  inDoorArea,
  newOpening,
  openingHeights,
  openingNames,
  openingProblems,
  openingSchema,
  outOfDoorArea,
  parseOpeningOffset,
  parseOpeningWidth,
  placeOpening,
  wallInShape,
  wallSide,
  type DoorArea,
  type Opening,
} from "./openings";
import { roomCorners, roomWalls, type Floor, type Room } from "./room-shape";

// One room of each shape, as in the tests of the shapes, with numbers that are easy to follow by hand.
const rectangle: Floor = { width_m: 4, length_m: 5 };
const lShape: Floor = { width_m: 4, length_m: 5, shape: { kind: "l_shape", walls_m: { b: 2, c: 1.5 } } };
const tShape: Floor = { width_m: 6, length_m: 5, shape: { kind: "t_shape", walls_m: { b: 2, c: 2, e: 1.5 } } };
const uShape: Floor = { width_m: 6, length_m: 5, shape: { kind: "u_shape", walls_m: { a: 2, b: 2.5, c: 1.5 } } };
const angled: Floor = { width_m: 4, length_m: 5, shape: { kind: "angled_corner", walls_m: { a: 3, c: 4 } } };
const ROOMS: [string, Floor][] = [
  ["rectangle", rectangle],
  ["L-shape", lShape],
  ["T-shape", tShape],
  ["U-shape", uShape],
  ["angled corner", angled],
];

const door = (wall: Opening["wall"], offset_m: number, width_m = 0.9): Opening => ({ kind: "door", wall, offset_m, width_m });
/** Points without the noise of adding up decimals, and without -0: for comparing them with numbers written by hand. */
const plain = (points: readonly Point[]) => points.map(({ x, z }) => ({ x: Math.round(x * 1e9) / 1e9 + 0, z: Math.round(z * 1e9) / 1e9 + 0 }));
const window_ = (wall: Opening["wall"], offset_m: number, width_m = 1.2): Opening => ({ kind: "window", wall, offset_m, width_m });

/** A small seeded random generator, so that the random tests are the same every time. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Whether a point is inside the outline of the room, by counting the walls that a line to the right of it crosses: written here, apart from the code under test. */
function inside(p: Point, outline: Point[]): boolean {
  let crossings = 0;
  for (let i = 0; i < outline.length; i++) {
    const [a, b] = [outline[i], outline[(i + 1) % outline.length]];
    if (a.z > p.z !== b.z > p.z && p.x < a.x + ((p.z - a.z) * (b.x - a.x)) / (b.z - a.z)) crossings++;
  }
  return crossings % 2 === 1;
}

describe("openingSchema", () => {
  it("takes a door and a window, each with a wall, a distance from the left end of it and a width", () => {
    expect(openingSchema.parse(door("a", 1))).toEqual({ kind: "door", wall: "a", offset_m: 1, width_m: 0.9 });
    expect(openingSchema.parse({ kind: "window", wall: "h", offset_m: 0, width_m: 20 })).toEqual({ kind: "window", wall: "h", offset_m: 0, width_m: 20 });
  });

  it("holds each kind to its own widths: a door 0.5 to 5 m, a window 0.2 to 20 m", () => {
    expect(openingSchema.safeParse(door("a", 0, 0.5)).success).toBe(true);
    expect(openingSchema.safeParse(door("a", 0, 0.49)).success).toBe(false);
    expect(openingSchema.safeParse(door("a", 0, 5)).success).toBe(true);
    expect(openingSchema.safeParse(door("a", 0, 5.01)).success).toBe(false);
    expect(openingSchema.safeParse(window_("a", 0, 0.2)).success).toBe(true);
    expect(openingSchema.safeParse(window_("a", 0, 0.19)).success).toBe(false);
    expect(openingSchema.safeParse(window_("a", 0, 20.01)).success).toBe(false);
  });

  it("refuses a distance below 0 or past the longest wall, a wall that is not a letter of a wall, and another kind", () => {
    expect(openingSchema.safeParse(door("a", -0.01)).success).toBe(false);
    expect(openingSchema.safeParse(door("a", 20)).success).toBe(true);
    expect(openingSchema.safeParse(door("a", 20.01)).success).toBe(false);
    expect(openingSchema.safeParse({ ...door("a", 1), wall: "i" }).success).toBe(false);
    expect(openingSchema.safeParse({ ...door("a", 1), wall: "A" }).success).toBe(false);
    expect(openingSchema.safeParse({ ...door("a", 1), kind: "hatch" }).success).toBe(false);
  });
});

describe("openingNames", () => {
  it("numbers the doors and the windows each on their own, in the order of the list", () => {
    expect(openingNames([door("a", 0), window_("b", 0), window_("c", 0), door("d", 0)])).toEqual(["Door 1", "Window 1", "Window 2", "Door 2"]);
    expect(openingNames([])).toEqual([]);
  });
});

describe("wallSide", () => {
  const sides = (room: Floor) => roomWalls(room).map((wall) => `${wall.letter}:${wallSide(room, wall)}`);

  it("says which side of the room each wall of a rectangle is on", () => {
    expect(sides(rectangle)).toEqual(["a:back", "b:right", "c:front", "d:left"]);
  });

  it("calls the walls of the part that is not floor inner, and the cut of an angled corner slanted", () => {
    expect(sides(lShape)).toEqual(["a:back", "b:inner", "c:inner", "d:right", "e:front", "f:left"]);
    expect(sides(tShape)).toEqual(["a:back", "b:right", "c:inner", "d:inner", "e:front", "f:inner", "g:inner", "h:left"]);
    expect(sides(uShape)).toEqual(["a:back", "b:inner", "c:inner", "d:inner", "e:back", "f:right", "g:front", "h:left"]);
    expect(sides(angled)).toEqual(["a:back", "b:slanted", "c:right", "d:front", "e:left"]);
  });
});

describe("placeOpening: where a door or a window is", () => {
  it("measures from the left end of the wall as seen from inside the room, facing it", () => {
    // Facing the back wall, the left is -x; facing the right wall, the back; facing the front wall, +x; facing the left wall, the front.
    expect(placeOpening(rectangle, door("a", 1))).toMatchObject({ from: { x: -1, z: -2.5 }, to: { x: -0.1, z: -2.5 } });
    expect(placeOpening(rectangle, door("b", 1))).toMatchObject({ from: { x: 2, z: -1.5 }, to: { x: 2, z: -0.6 } });
    expect(placeOpening(rectangle, door("c", 1))).toMatchObject({ from: { x: 1, z: 2.5 }, to: { x: 0.1, z: 2.5 } });
    expect(placeOpening(rectangle, door("d", 1))).toMatchObject({ from: { x: -2, z: 1.5 }, to: { x: -2, z: 0.6 } });
  });

  it("has every door start on the left of someone in the room who faces its wall, along that wall, in every room", () => {
    for (const [name, room] of ROOMS) {
      const outline = roomCorners(room);
      for (const wall of roomWalls(room)) {
        const placed = placeOpening(room, door(wall.letter, 0, Math.min(0.5, wall.length_m)))!;
        const middle = { x: (wall.from.x + wall.to.x) / 2, z: (wall.from.z + wall.to.z) / 2 };
        // Which side of the wall is the room: a point a centimetre off it, one way or the other.
        const across = { x: -(wall.to.z - wall.from.z) / wall.length_m, z: (wall.to.x - wall.from.x) / wall.length_m };
        const off = (sign: number) => ({ x: middle.x + sign * 0.01 * across.x, z: middle.z + sign * 0.01 * across.z });
        const standing = inside(off(1), outline) ? off(1) : off(-1);
        expect(inside(off(1), outline) !== inside(off(-1), outline), `${name} ${wall.letter}`).toBe(true);
        // Facing the wall from there, with y up, the left hand points to (forward z, -forward x).
        const forward = { x: middle.x - standing.x, z: middle.z - standing.z };
        const left = { x: forward.z, z: -forward.x };
        expect((placed.from.x - middle.x) * left.x + (placed.from.z - middle.z) * left.z, `${name} ${wall.letter}`).toBeGreaterThan(0);
        // The places are rounded to a millionth of a metre, as the corners of the room are.
        expect(Math.hypot(placed.from.x - wall.from.x, placed.from.z - wall.from.z), `${name} ${wall.letter}`).toBeCloseTo(0, 5);
        expect(Math.hypot(placed.to.x - placed.from.x, placed.to.z - placed.from.z), `${name} ${wall.letter}`).toBeCloseTo(Math.min(0.5, wall.length_m), 5);
      }
    }
  });

  it("goes along a slanted wall too, and has no place in a wall that the room does not have", () => {
    // The cut of the angled corner runs from (1, -2.5) to (2, -1.5), which is 1.41 m long.
    const placed = placeOpening(angled, door("b", 0, Math.SQRT2))!;
    expect(placed.from).toEqual({ x: 1, z: -2.5 });
    expect(placed.to.x).toBeCloseTo(2, 5);
    expect(placed.to.z).toBeCloseTo(-1.5, 5);
    expect(placeOpening(rectangle, door("e", 0))).toBeNull();
  });
});

describe("openingHeights", () => {
  it("has a door from the floor to 2 m and a window from 90 cm to 2.1 m", () => {
    expect(openingHeights("door", 2.5)).toEqual({ bottom: 0, top: 2 });
    expect(openingHeights("window", 2.5)).toEqual({ bottom: 0.9, top: 2.1 });
  });

  it("stops them 10 cm under the ceiling of a low room", () => {
    expect(openingHeights("door", 2)).toEqual({ bottom: 0, top: 1.9 });
    expect(openingHeights("window", 2)).toEqual({ bottom: 0.9, top: 1.9 });
    expect(openingHeights("window", 2.2)).toEqual({ bottom: 0.9, top: 2.1 });
  });
});

describe("doorAreas: the floor kept clear in front of a door", () => {
  it("is as wide as the door and as deep as it is wide, but at most 1 m", () => {
    expect(doorClearDepth(0.5)).toBe(0.5);
    expect(doorClearDepth(0.9)).toBe(0.9);
    expect(doorClearDepth(1)).toBe(1);
    expect(doorClearDepth(1.8)).toBe(DOOR_CLEAR_DEPTH_M);
  });

  it("lies in front of the door, on the side of the room", () => {
    const room: Floor = { ...rectangle, openings: [door("a", 1)] };
    expect(doorAreas(room).map(({ door: number, corners }) => ({ number, corners: plain(corners) }))).toEqual([
      { number: 0, corners: [{ x: -1, z: -2.5 }, { x: -0.1, z: -2.5 }, { x: -0.1, z: -1.6 }, { x: -1, z: -1.6 }] },
    ]);
    const right: Floor = { ...rectangle, openings: [door("b", 2, 1.5)] };
    expect(plain(doorAreas(right)[0].corners)).toEqual([{ x: 2, z: -0.5 }, { x: 2, z: 1 }, { x: 1, z: 1 }, { x: 1, z: -0.5 }]);
  });

  it("has one for each door, numbered among the doors, and none for a window", () => {
    const room: Floor = { ...rectangle, openings: [window_("a", 0.5), door("c", 1), window_("b", 1), door("d", 1)] };
    expect(doorAreas(room).map(({ door: number }) => number)).toEqual([0, 1]);
    expect(doorAreas({ ...rectangle, openings: [window_("a", 0.5)] })).toEqual([]);
    expect(doorAreas(rectangle)).toEqual([]);
  });

  it("is on the floor, in front of every wall of every shape", () => {
    for (const [name, room] of ROOMS) {
      const outline = roomCorners(room);
      for (const wall of roomWalls(room)) {
        if (wall.length_m < 1) continue;
        const width = Math.min(0.9, wall.length_m - 0.2);
        const [area] = doorAreas({ ...room, openings: [door(wall.letter, (wall.length_m - width) / 2, width)] });
        // The middle of the area, and points just inside each of its corners, are on the floor.
        const middle = { x: area.corners.reduce((sum, c) => sum + c.x, 0) / 4, z: area.corners.reduce((sum, c) => sum + c.z, 0) / 4 };
        expect(inside(middle, outline), `${name} ${wall.letter}`).toBe(true);
        for (const corner of area.corners) {
          const near = { x: corner.x + (middle.x - corner.x) * 0.01, z: corner.z + (middle.z - corner.z) * 0.01 };
          expect(inside(near, outline), `${name} ${wall.letter}`).toBe(true);
        }
      }
    }
  });

  it("is kept for a room, and made again for other doors", () => {
    const room: Floor = { ...rectangle, openings: [door("a", 1)] };
    expect(doorAreas(room)).toBe(doorAreas(room));
    const moved: Floor = { ...room, openings: [door("a", 2)] };
    expect(plain(doorAreas(moved)[0].corners)[0]).toEqual({ x: 0, z: -2.5 });
    // The same room with another list of doors in it, and then another size, is not given what was kept for it.
    const same: Floor = { ...rectangle, openings: [door("a", 1)] };
    doorAreas(same);
    same.openings = [door("a", 2)];
    expect(plain(doorAreas(same)[0].corners)[0]).toEqual({ x: 0, z: -2.5 });
    (same as { width_m: number }).width_m = 6;
    expect(plain(doorAreas(same)[0].corners)[0]).toEqual({ x: -1, z: -2.5 });
  });
});

describe("outOfDoorArea: getting a piece out of the floor in front of a door", () => {
  const room: Floor = { ...rectangle, openings: [door("a", 1.5, 1)] };
  const [area] = doorAreas(room);
  const piece = (x_m: number, z_m: number, rotation_deg = 0, width_m = 0.6, depth_m = 0.4): Footprint => ({ x_m, z_m, width_m, depth_m, rotation_deg });

  it("is nothing for a piece that is clear of it, or only touches it", () => {
    expect(outOfDoorArea(piece(1.5, 0), area)).toBeNull();
    // The area is x from -0.5 to 0.5 and z from -2.5 to -1.5; this piece touches its right side.
    expect(outOfDoorArea(piece(0.8, -2, 0), area)).toBeNull();
    expect(inDoorArea(piece(0.8, -2, 0), area)).toBe(false);
  });

  it("takes a piece near the far side of the area out into the room, and one near an end out along the wall", () => {
    // The way out, with its numbers made plain: -0 is 0.
    const way = (footprint: Footprint) => {
      const found = outOfDoorArea(footprint, area)!;
      return [found.x + 0, found.z + 0, Math.round(found.depth * 1e9) / 1e9];
    };
    expect(way(piece(0, -1.6))).toEqual([0, 1, 0.3]);
    expect(way(piece(0.6, -2.3))).toEqual([1, 0, 0.2]);
    expect(way(piece(-0.7, -2.3))).toEqual([-1, 0, 0.1]);
  });

  it("never takes a piece out through the wall, even when that would be the shortest way", () => {
    // Most of this piece is behind the wall: through the wall would be 0.1 m, but that is out of the room.
    const way = outOfDoorArea(piece(0, -2.6, 0, 0.6, 0.4), area)!;
    expect(way.x * area.inward.x + way.z * area.inward.z).toBeGreaterThanOrEqual(0);
  });

  /** How far a footprint has to move in a direction to be out of an area, found by halving: in it at 0, out of it from some distance on, since both are convex. */
  const distanceOut = (footprint: Footprint, each: DoorArea, direction: Point) => {
    const at = (distance: number) => ({ ...footprint, x_m: footprint.x_m + direction.x * distance, z_m: footprint.z_m + direction.z * distance });
    let [low, high] = [0, 5];
    for (let step = 0; step < 60; step++) {
      const middle = (low + high) / 2;
      if (inDoorArea(at(middle), each)) low = middle;
      else high = middle;
    }
    return high;
  };

  it("has a check of these tests that finds the way out by itself", () => {
    // Out of it 1e-9 before 0.3, since touching is not being in it.
    expect(distanceOut(piece(0, -1.6), area, { x: 0, z: 1 })).toBeCloseTo(0.3, 6);
  });

  it("moves a piece in the area out of it by the shortest of the ways that do not go through the wall, whatever its turn (300 pieces)", () => {
    const next = random(31);
    const doors: Floor[] = [
      { ...rectangle, openings: [door("c", 1, 0.9)] },
      { ...lShape, openings: [door("c", 0.2, 1)] },
      { ...angled, openings: [door("b", 0.1, 1.2)] },
    ];
    let moved = 0;
    for (let run = 0; run < 300; run++) {
      const [each] = doorAreas(doors[run % doors.length]);
      const middle = { x: (each.corners[0].x + each.corners[2].x) / 2, z: (each.corners[0].z + each.corners[2].z) / 2 };
      const foot = piece(middle.x + (next() - 0.5) * 1.6, middle.z + (next() - 0.5) * 1.6, next() * 360, 0.2 + next() * 0.8, 0.2 + next() * 0.8);
      const way = outOfDoorArea(foot, each);
      if (!way) continue;
      moved++;
      const after = { ...foot, x_m: foot.x_m + way.x * way.depth, z_m: foot.z_m + way.z * way.depth };
      expect(inDoorArea(after, each), `${run}`).toBe(false);
      expect(way.x * each.inward.x + way.z * each.inward.z, `${run}`).toBeGreaterThanOrEqual(-1e-9);
      // The three ways out that do not go through the wall, each found by halving: into the room, and along the wall either way.
      const back = { x: -each.along.x, z: -each.along.z };
      const shortest = Math.min(distanceOut(foot, each, each.inward), distanceOut(foot, each, each.along), distanceOut(foot, each, back));
      expect(way.depth, `${run}`).toBeCloseTo(shortest, 6);
    }
    expect(moved).toBeGreaterThan(100);
  });
});

describe("openingProblems: doors and windows that do not fit", () => {
  it("finds nothing wrong with doors and windows that fit their walls, touching each other or a corner", () => {
    const room: Floor = { ...rectangle, openings: [door("a", 0), window_("a", 0.9, 1.2), window_("a", 2.1, 1.9), door("c", 3.1)] };
    expect(openingProblems(room)).toEqual([]);
    expect(openingProblems(rectangle)).toEqual([]);
  });

  it("tells one in a wall that the room does not have, at its wall", () => {
    expect(openingProblems({ ...rectangle, openings: [door("f", 0)] })).toEqual([
      { index: 0, field: "wall", message: "Door 1 is in wall F, which this room does not have: its walls are A to D." },
    ]);
    expect(openingProblems({ ...tShape, openings: [door("h", 0)] })).toEqual([]);
  });

  it("tells one that is wider than its wall at its width, and one that goes past the end at its distance", () => {
    expect(openingProblems({ ...lShape, openings: [window_("c", 0, 1.6)] })).toEqual([
      { index: 0, field: "width_m", message: "Window 1 is wider than wall C, which is 1.5 m long." },
    ]);
    expect(openingProblems({ ...rectangle, openings: [door("a", 3.2)] })).toEqual([
      { index: 0, field: "offset_m", message: "Door 1 goes past the end of wall A, which is 4 m long: it can start at most 3.1 m from the left end." },
    ]);
    expect(openingProblems({ ...rectangle, openings: [door("a", 3.1)] })).toEqual([]);
    // 5 cm past the end is past the end too.
    expect(openingProblems({ ...rectangle, openings: [door("a", 3.15)] })).toHaveLength(1);
  });

  it("tells one that overlaps one before it in the same wall, at the later one, and not across walls", () => {
    const room: Floor = { ...rectangle, openings: [window_("b", 1, 1.2), door("b", 2), door("d", 1)] };
    expect(openingProblems(room)).toEqual([{ index: 1, field: "offset_m", message: "Door 1 overlaps window 1 in wall B." }]);
  });

  it("calls them by the names it is given", () => {
    expect(openingProblems({ ...rectangle, openings: [door("a", 3.5)] }, ["Door 2"])[0].message).toMatch(/^Door 2 goes past/);
  });
});

describe("newOpening: where a door or a window that is added goes", () => {
  it("puts a door in the middle of the front wall and a window in the middle of the back wall, at the usual widths", () => {
    expect(newOpening(rectangle, "door")).toEqual({ kind: "door", wall: "c", offset_m: 1.55, width_m: DEFAULT_OPENING_WIDTH_M.door });
    expect(newOpening(rectangle, "window")).toEqual({ kind: "window", wall: "a", offset_m: 1.4, width_m: DEFAULT_OPENING_WIDTH_M.window });
  });

  it("puts the next one in the middle of the biggest free part of the wall, and then in the longest wall with room", () => {
    const one: Floor = { ...rectangle, openings: [newOpening(rectangle, "window")] };
    const second = newOpening(one, "window");
    expect(second).toMatchObject({ wall: "a", offset_m: 0.1 });
    const two: Floor = { ...rectangle, openings: [...one.openings!, second] };
    const third = newOpening(two, "window");
    expect(third).toMatchObject({ wall: "a", offset_m: 2.7 });
    const three: Floor = { ...rectangle, openings: [...two.openings!, third] };
    // The back wall is full now; the right wall and the left wall are as long, and the right wall comes first.
    expect(newOpening(three, "window")).toMatchObject({ wall: "b", offset_m: 1.9 });
    expect(openingProblems({ ...three, openings: [...three.openings!, newOpening(three, "window")] })).toEqual([]);
  });

  it("goes in the front or the back wall of every shape, and fits", () => {
    for (const [name, room] of ROOMS) {
      for (const kind of ["door", "window"] as const) {
        const opening = newOpening(room, kind);
        const wall = roomWalls(room).find((each) => each.letter === opening.wall)!;
        expect(wallSide(room, wall), `${name} ${kind}`).toBe(kind === "door" ? "front" : "back");
        expect(openingProblems({ ...room, openings: [opening] }), `${name} ${kind}`).toEqual([]);
      }
    }
    // The back of a U is two walls, and the longer one is chosen: A is 2 m, E is 2.5 m.
    expect(newOpening(uShape, "window").wall).toBe("e");
  });

  it("starts at the left end of the wall it wanted when no wall has room, and the problem is then told", () => {
    const small: Floor = { width_m: 1, length_m: 1 };
    const opening = newOpening(small, "door");
    expect(opening).toEqual({ kind: "door", wall: "c", offset_m: 0, width_m: 0.9 });
    const full: Floor = { ...rectangle, openings: Array.from({ length: 4 }, (_, index) => window_((["a", "b", "c", "d"] as const)[index], 0, index % 2 ? 5 : 4)) };
    expect(newOpening(full, "door")).toEqual({ kind: "door", wall: "c", offset_m: 0, width_m: 0.9 });
    expect(openingProblems({ ...full, openings: [...full.openings!, newOpening(full, "door")] })).toHaveLength(1);
  });
});

describe("wallInShape: the wall a door or a window goes in when the room takes another shape", () => {
  it("keeps it on its side of the room: the front, the back, the right or the left", () => {
    expect(["a", "b", "c", "d"].map((wall) => wallInShape(wall, rectangle, lShape))).toEqual(["a", "d", "e", "f"]);
    expect(["a", "b", "c", "d"].map((wall) => wallInShape(wall, rectangle, tShape))).toEqual(["a", "b", "e", "h"]);
    expect(["a", "b", "c", "d", "e"].map((wall) => wallInShape(wall, angled, rectangle))).toEqual(["a", "b", "b", "c", "d"]);
  });

  it("goes in the first wall of the side that it fits in, when the side has two", () => {
    // The back of the U is wall A, 2 m long, and wall E, 2.5 m long.
    expect(wallInShape("a", rectangle, uShape)).toBe("a");
    expect(wallInShape("a", rectangle, uShape, { offset_m: 0.5, width_m: 1.2 })).toBe("a");
    expect(wallInShape("a", rectangle, uShape, { offset_m: 1, width_m: 1.2 })).toBe("e");
    expect(wallInShape("a", rectangle, uShape, { offset_m: 2, width_m: 1.2 })).toBe("a");
  });

  it("keeps the letter of one in a wall inside the room, in a slanted wall, or in a wall that the room did not have", () => {
    expect(wallInShape("c", lShape, rectangle)).toBe("c");
    // Wall B of the L is inside the room, and the T has inner walls of its own (C, D, F and G): B stays B.
    expect(wallInShape("b", lShape, tShape)).toBe("b");
    expect(wallInShape("b", angled, lShape)).toBe("b");
    expect(wallInShape("g", rectangle, tShape)).toBe("g");
    expect(wallInShape("", rectangle, lShape)).toBe("");
  });
});

describe("counting and describing the doors and windows", () => {
  const room: Room = { width_m: 4, length_m: 5, height_m: 2.5, openings: [door("c", 1), window_("a", 0.5), window_("b", 1)] };

  it("counts them, in a few words", () => {
    expect(countOpenings(room)).toBe("1 door and 2 windows");
    expect(countOpenings({ openings: [window_("a", 0)] })).toBe("1 window");
    expect(countOpenings({ openings: [door("a", 0), door("b", 0)] })).toBe("2 doors");
    expect(countOpenings({})).toBe("");
    expect(countOpenings({ openings: [] })).toBe("");
  });

  it("says the walls they are in, each wall once", () => {
    expect(describeOpenings(room)).toBe("1 door in wall C and 2 windows in walls A and B");
    expect(describeOpenings({ openings: [window_("b", 0), window_("b", 2), window_("a", 0)] })).toBe("3 windows in walls A and B");
    expect(describeOpenings({ openings: [window_("d", 0), window_("d", 2)] })).toBe("2 windows in wall D");
    expect(describeOpenings({})).toBe("");
  });

  it("has a limit that is not reached by any room that is drawn here", () => {
    expect(MAX_OPENINGS).toBe(12);
  });
});

describe("parseOpeningOffset and parseOpeningWidth: what the user typed", () => {
  it("reads a distance with a decimal point or comma, from 0 up to the longest wall", () => {
    expect(parseOpeningOffset("Door 1", "0")).toEqual({ ok: true, value: 0 });
    expect(parseOpeningOffset("Door 1", " 1,25 ")).toEqual({ ok: true, value: 1.25 });
    expect(parseOpeningOffset("Door 1", "20")).toEqual({ ok: true, value: 20 });
  });

  it("says what is wrong with a distance", () => {
    expect(parseOpeningOffset("Door 1", "")).toEqual({ ok: false, message: "Enter how far door 1 is from the left end of the wall, in metres." });
    expect(parseOpeningOffset("Window 2", "abc")).toEqual({ ok: false, message: "The distance must be a number, for example 0.5." });
    expect(parseOpeningOffset("Window 2", "-1")).toEqual({ ok: false, message: "The distance must be a number, for example 0.5." });
    expect(parseOpeningOffset("Window 2", "20.5")).toEqual({ ok: false, message: "The distance must be between 0 and 20 m." });
  });

  it("reads a width, and says what is wrong with one for each kind", () => {
    expect(parseOpeningWidth("door", "Door 1", "0,9")).toEqual({ ok: true, value: 0.9 });
    expect(parseOpeningWidth("door", "Door 1", "")).toEqual({ ok: false, message: "Enter the width of door 1 in metres." });
    expect(parseOpeningWidth("door", "Door 1", "wide")).toEqual({ ok: false, message: "The width must be a number, for example 0.9." });
    expect(parseOpeningWidth("window", "Window 1", "wide")).toEqual({ ok: false, message: "The width must be a number, for example 1.2." });
    expect(parseOpeningWidth("door", "Door 1", "0.4")).toEqual({ ok: false, message: "A door must be between 0.5 and 5 m wide." });
    expect(parseOpeningWidth("door", "Door 1", "5.5")).toEqual({ ok: false, message: "A door must be between 0.5 and 5 m wide." });
    expect(parseOpeningWidth("window", "Window 1", "0.1")).toEqual({ ok: false, message: "A window must be between 0.2 and 20 m wide." });
    expect(parseOpeningWidth("window", "Window 1", "0.2")).toEqual({ ok: true, value: 0.2 });
  });
});
