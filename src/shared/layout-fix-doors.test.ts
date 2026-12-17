import { describe, expect, it } from "vitest";
import { footprintCorners, overlapArea, type Point } from "./footprint";
import { typicalItem, type FurnitureLabel } from "./furniture";
import { footprintOf, isRug, type Pose } from "./layout";
import { FIX_ATTEMPTS, describeProblems, findProblems, fixLayout, isValid, placeNearest, repair, type Piece } from "./layout-fix";
import type { Opening } from "./openings";
import { roomCorners, roomWalls, type Room } from "./room-shape";

// US-31: the floor in front of a door is kept clear, as the walls are kept. What `fixLayout` calls fine is looked at
// again by checks that share no code with its own: whether a piece is in front of a door is found by points of the
// piece, in the terms of the wall of the door, and whether pieces share floor and stay in the room as in US-30.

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

const door = (wall: Opening["wall"], offset_m: number, width_m = 0.9): Opening => ({ kind: "door", wall, offset_m, width_m });
const window_ = (wall: Opening["wall"], offset_m: number, width_m = 1.2): Opening => ({ kind: "window", wall, offset_m, width_m });
const piece = (label: FurnitureLabel, width_cm: number, depth_cm: number): Piece => ({ ...typicalItem(label), label, width_cm, depth_cm });
const at = (x_m: number, z_m: number, rotation_deg = 0): Pose => ({ x_m, z_m, rotation_deg });

/** Whether a point is inside an outline, by counting the sides that a line to the right of it crosses. */
function inside(p: Point, outline: readonly Point[]): boolean {
  let crossings = 0;
  for (let i = 0; i < outline.length; i++) {
    const [a, b] = [outline[i], outline[(i + 1) % outline.length]];
    if (a.z > p.z !== b.z > p.z && p.x < a.x + ((p.z - a.z) * (b.x - a.x)) / (b.z - a.z)) crossings++;
  }
  return crossings % 2 === 1;
}

/**
 * The doors that a piece stands in front of, by a check of its own: points all over the footprint, a little inside its
 * edges, and whether any of them is in the floor kept clear in front of a door, which is worked out here from the wall
 * of the door: as wide as the door, from the wall into the room as deep as the door is wide, up to 1 m.
 */
function doorsBlocked(pieces: readonly Piece[], poses: readonly Pose[], room: Room): { piece: number; door: number }[] {
  const outline = roomCorners(room);
  const doors = (room.openings ?? []).filter((opening) => opening.kind === "door");
  const found: { piece: number; door: number }[] = [];
  pieces.forEach((each, index) => {
    if (isRug(each)) return;
    const [a, b, , d] = footprintCorners(footprintOf(each, poses[index]));
    const points: Point[] = [];
    for (let i = 0; i <= 40; i++) {
      for (let k = 0; k <= 40; k++) {
        const [u, v] = [0.001 + (0.998 * i) / 40, 0.001 + (0.998 * k) / 40];
        points.push({ x: a.x + u * (b.x - a.x) + v * (d.x - a.x), z: a.z + u * (b.z - a.z) + v * (d.z - a.z) });
      }
    }
    doors.forEach((opening, number) => {
      const wall = roomWalls(room).find((one) => one.letter === opening.wall)!;
      const along = { x: (wall.to.x - wall.from.x) / wall.length_m, z: (wall.to.z - wall.from.z) / wall.length_m };
      // The side of the wall that the room is on: the side where a point a centimetre off its middle is inside the outline.
      const middle = { x: (wall.from.x + wall.to.x) / 2, z: (wall.from.z + wall.to.z) / 2 };
      const sign = inside({ x: middle.x - along.z * 0.01, z: middle.z + along.x * 0.01 }, outline) ? 1 : -1;
      const into = { x: -along.z * sign, z: along.x * sign };
      const depth = Math.min(opening.width_m, 1);
      const blocked = points.some((p) => {
        const s = (p.x - wall.from.x) * along.x + (p.z - wall.from.z) * along.z;
        const t = (p.x - wall.from.x) * into.x + (p.z - wall.from.z) * into.z;
        return s > opening.offset_m + 1e-6 && s < opening.offset_m + opening.width_m - 1e-6 && t > 1e-6 && t < depth - 1e-6;
      });
      if (blocked) found.push({ piece: index, door: number });
    });
  });
  return found;
}

/** The pieces that have a corner outside the outline of the room, by a little more than a hair. */
function cornersOutside(pieces: readonly Piece[], poses: readonly Pose[], room: Room): number[] {
  const outline = roomCorners(room);
  return pieces.flatMap((each, index) => {
    const corners = footprintCorners(footprintOf(each, poses[index]));
    // Each corner pulled a micrometre towards the middle of the piece, so that one on a wall counts as inside.
    const middle = { x: poses[index].x_m, z: poses[index].z_m };
    const out = corners.some((c) => !inside({ x: c.x + (middle.x - c.x) * 1e-6, z: c.z + (middle.z - c.z) * 1e-6 }, outline));
    return out ? [index] : [];
  });
}

/** The pairs of pieces that share more than a hair of floor, by the exact area. A rug may lie under others. */
function sharedFloor(pieces: readonly Piece[], poses: readonly Pose[]): [number, number][] {
  const shared: [number, number][] = [];
  for (let a = 0; a < pieces.length; a++) {
    for (let b = a + 1; b < pieces.length; b++) {
      if (isRug(pieces[a]) || isRug(pieces[b])) continue;
      if (overlapArea(footprintOf(pieces[a], poses[a]), footprintOf(pieces[b], poses[b])) > 1e-8) shared.push([a, b]);
    }
  }
  return shared;
}

const sofa = piece("sofa", 200, 90);
const table = piece("coffee_table", 100, 60);
const rug = piece("rug", 160, 230);
// A rectangle 4 x 5 m with a door in the middle of the front wall: the floor kept clear is x from -0.45 to 0.45 and z from 1.6 to 2.5.
const withDoor: Room = { width_m: 4, length_m: 5, height_m: 2.5, openings: [door("c", 1.55)] };

describe("the check of these tests", () => {
  it("sees a piece in front of a door, and none beside it or behind the floor kept clear", () => {
    expect(doorsBlocked([table], [at(0, 2)], withDoor)).toEqual([{ piece: 0, door: 0 }]);
    expect(doorsBlocked([table], [at(1, 2)], withDoor)).toEqual([]);
    expect(doorsBlocked([table], [at(0, 1.29)], withDoor)).toEqual([]);
    expect(doorsBlocked([table], [at(0, 1.31)], withDoor)).toEqual([{ piece: 0, door: 0 }]);
    expect(doorsBlocked([rug], [at(0, 1.3)], withDoor)).toEqual([]);
  });
});

describe("findProblems with doors (US-31)", () => {
  it("finds a piece in front of a door, by the door's number among the doors", () => {
    const room: Room = { ...withDoor, openings: [window_("a", 1), door("b", 2), door("c", 1.55)] };
    const problems = findProblems([sofa, table], [at(-1, -1.5), at(0, 2)], room);
    expect(problems.doorways).toEqual([{ piece: 1, door: 1 }]);
    expect(isValid(problems)).toBe(false);
    expect(describeProblems([sofa, table], problems)).toEqual(["Coffee table (item 2) stands in front of door 2."]);
  });

  it("lets a rug lie in front of a door, and anything stand in front of a window", () => {
    expect(findProblems([rug], [at(0, 1.3)], withDoor).doorways).toEqual([]);
    const windows: Room = { ...withDoor, openings: [window_("c", 1.4)] };
    expect(isValid(findProblems([table], [at(0, 2)], windows))).toBe(true);
  });

  it("does not count a piece that only touches the floor kept clear", () => {
    // The table is 60 cm deep, so at z = 1.3 its front is at z = 1.6, the far side of the floor kept clear.
    expect(findProblems([table], [at(0, 1.3)], withDoor).doorways).toEqual([]);
    expect(findProblems([table], [at(0.95, 2.1)], withDoor).doorways).toEqual([]);
  });
});

describe("fixing a layout with doors (US-31)", () => {
  it("moves a piece out from in front of a door the shortest way into the room, and keeps the rest where it was", () => {
    // The sofa stands 10 cm from the left wall, so that it is fine as it is, with the gaps the fixing aims for.
    const given = [at(0, 2.1), at(-0.9, -1.5, 0)];
    const result = fixLayout([table, sofa], given, withDoor);
    expect(result.ok).toBe(true);
    expect(result.attempts).toBe(1);
    expect(result.adjusted).toEqual([0]);
    expect(doorsBlocked([table, sofa], result.poses, withDoor)).toEqual([]);
    // The table is 100 x 60 cm, from z = 1.8 to 2.4, and wider than the door: into the room it is out at z = 1.6, 0.8 m
    // away, which is shorter than 0.95 m along the wall either way.
    expect(result.poses[0].x_m).toBeCloseTo(0, 9);
    expect(result.poses[0].z_m).toBeCloseTo(1.3, 9);
    expect(result.poses[1]).toEqual(given[1]);
  });

  it("leaves a rug that lies in front of a door where it is, when it fixes the rest", () => {
    const result = fixLayout([table, rug], [at(0, 2.1), at(-0.5, 1.2)], withDoor);
    expect(result.ok).toBe(true);
    expect(result.adjusted).toEqual([0]);
    expect(result.poses[1]).toEqual(at(-0.5, 1.2));
  });

  it("gives up on a layout that cannot be made fine without a piece in front of a door, even when nothing overlaps", () => {
    // 1.2 x 1.2 m with a door of 0.9 m in the middle of the front wall: the floor kept clear leaves strips of 15 cm at the
    // sides and 30 cm at the back, too narrow for a table of 45 cm, which therefore stays in front of the door.
    const small: Room = { width_m: 1.2, length_m: 1.2, height_m: 2.5, openings: [door("c", 0.15)] };
    const side = piece("side_table", 45, 45);
    const result = fixLayout([side], [at(0, 0)], small);
    expect(result.ok).toBe(false);
    expect(result.attempts).toBe(FIX_ATTEMPTS);
    expect(isValid(findProblems([side], result.poses, small))).toBe(false);
  });

  it("does not call a try fine that leaves a piece in front of a door, though nothing in it overlaps or sticks out", () => {
    // Found by a search over random small rooms: the first try of the fixing (a push, then the search for free places)
    // leaves the second dresser in front of door 2 with nothing else wrong, which only counting the doors calls a problem.
    const room: Room = { width_m: 3.8, length_m: 2.4, height_m: 2.5, openings: [door("a", 1.28), door("b", 0.31)] };
    const pieces = [piece("dresser", 120, 50), piece("sofa", 200, 90), piece("dresser", 120, 50)];
    const given = [at(-0.16751575185917317, -0.34457972813397647, 0), at(1.3820815362501888, -0.8124390173703432, 90), at(0.6931560380849987, -0.4187355374917388, 90)];
    const firstTry = placeNearest(pieces, repair(pieces, given, room).poses, room).poses;
    const left = findProblems(pieces, firstTry, room);
    expect([left.overlaps.length, left.outside.length, left.doorways]).toEqual([0, 0, [{ piece: 2, door: 1 }]]);

    const result = fixLayout(pieces, given, room);

    expect(isValid(findProblems(pieces, result.poses, room))).toBe(result.ok);
    if (result.ok) expect(doorsBlocked(pieces, result.poses, room)).toEqual([]);
  });

  it("calls a layout fine as it is given only when nothing stands in front of a door", () => {
    expect(fixLayout([table], [at(1.2, 2)], withDoor)).toMatchObject({ ok: true, attempts: 0, adjusted: [] });
    expect(fixLayout([table], [at(0.2, 2)], withDoor).attempts).toBeGreaterThan(0);
  });

  it("pushes a piece out into the room and along the wall, never through the wall", () => {
    const { poses } = repair([table], [at(0, 2.3)], withDoor);
    expect(doorsBlocked([table], poses, withDoor)).toEqual([]);
    expect(cornersOutside([table], poses, withDoor)).toEqual([]);
  });

  it("finds the nearest free place for a piece in front of a door, and leaves a rug where it is", () => {
    // The rug, 230 cm deep, reaches from z = 0.15 to 2.45, into the floor kept clear.
    const { poses, unplaced } = placeNearest([table, rug], [at(0.1, 2.1), at(0, 1.3)], withDoor);
    expect(unplaced).toEqual([]);
    expect(doorsBlocked([table], poses, withDoor)).toEqual([]);
    expect(poses[1]).toEqual(at(0, 1.3));
  });

  it("is what it was for a room without doors: with no doors or windows at all, an empty list, or only windows", () => {
    const pieces = [sofa, table, rug, piece("armchair", 80, 80)];
    const next = random(40);
    for (let run = 0; run < 20; run++) {
      const given = pieces.map(() => at((next() - 0.5) * 4, (next() - 0.5) * 5, Math.floor(next() * 4) * 90));
      const plain: Room = { width_m: 4, length_m: 5, height_m: 2.5 };
      const before = fixLayout(pieces, given, plain);
      expect(fixLayout(pieces, given, { ...plain, openings: [] }), `${run}`).toEqual(before);
      expect(fixLayout(pieces, given, { ...plain, openings: [window_("a", 1), window_("c", 0.5)] }), `${run}`).toEqual(before);
    }
  });
});

const LIVING: Piece[] = [
  piece("sofa", 200, 90),
  piece("armchair", 80, 80),
  piece("coffee_table", 100, 60),
  piece("tv_stand", 150, 40),
  piece("floor_lamp", 40, 40),
  piece("side_table", 50, 50),
  piece("bookshelf", 80, 30),
  piece("rug", 160, 230),
];

// Rooms with doors in walls of every kind: outer walls, an inner wall, the narrow part of a T and the slanted wall of an angled corner.
const CASES: { name: string; room: Room }[] = [
  { name: "rectangle 4 x 5 m, a door in the front and in the right wall", room: { width_m: 4, length_m: 5, height_m: 2.5, openings: [door("c", 1.55), door("b", 0.3), window_("a", 1.4)] } },
  {
    name: "L-shape 5 x 4 m, a door in the inner wall and the left wall",
    room: { width_m: 5, length_m: 4, height_m: 2.5, shape: { kind: "l_shape", walls_m: { b: 2, c: 2 } }, openings: [door("c", 0.5), door("f", 1)] },
  },
  {
    name: "T-shape 6 x 5 m, a door at the front of the narrow part",
    room: { width_m: 6, length_m: 5, height_m: 2.5, shape: { kind: "t_shape", walls_m: { b: 2, c: 2, e: 1.5 } }, openings: [door("e", 0.3), window_("a", 2)] },
  },
  {
    name: "angled corner 4 x 5 m, a door in the slanted wall",
    room: { width_m: 4, length_m: 5, height_m: 2.5, shape: { kind: "angled_corner", walls_m: { a: 2.6, c: 3.6 } }, openings: [door("b", 0.5)] },
  },
];

/** Any layout at all, in the overall rectangle: mostly square to the walls, some at an angle. */
function anyLayout(pieces: readonly Piece[], room: Room, next: () => number): Pose[] {
  return pieces.map(() => ({
    x_m: Math.round((next() - 0.5) * room.width_m * 1000) / 1000,
    z_m: Math.round((next() - 0.5) * room.length_m * 1000) / 1000,
    rotation_deg: next() < 0.75 ? Math.floor(next() * 4) * 90 : Math.round(next() * 3600) / 10,
  }));
}

describe.each(CASES)("fixLayout with doors: $name", ({ room }) => {
  const RUNS = 120;

  it("never calls a layout fine that has a piece in front of a door, in another piece or out of the room, and makes most of them fine", () => {
    const next = random(41);
    let fine = 0;
    let blockedGiven = 0;
    for (let run = 0; run < RUNS; run++) {
      const given = anyLayout(LIVING, room, next);
      if (doorsBlocked(LIVING, given, room).length > 0) blockedGiven++;
      const result = fixLayout(LIVING, given, room);
      expect(result.poses, `${run}`).toHaveLength(LIVING.length);
      if (result.ok) {
        fine++;
        expect(doorsBlocked(LIVING, result.poses, room), `${run}`).toEqual([]);
        expect(sharedFloor(LIVING, result.poses), `${run}`).toEqual([]);
        expect(cornersOutside(LIVING, result.poses, room), `${run}`).toEqual([]);
      } else {
        expect(result.attempts, `${run}`).toBe(FIX_ATTEMPTS);
        expect(isValid(findProblems(LIVING, result.poses, room)), `${run}`).toBe(false);
      }
    }
    // The random layouts put a piece in front of a door often enough for this to be a test of it.
    expect(blockedGiven).toBeGreaterThan(RUNS * 0.3);
    expect(fine / RUNS).toBeGreaterThanOrEqual(0.95);
  }, 120_000);

  it("sees a piece in front of a door wherever the check of these tests sees one, and hardly anywhere else", () => {
    const next = random(42);
    let seen = 0;
    let onlyByTheCode = 0;
    for (let run = 0; run < 60; run++) {
      const given = anyLayout(LIVING, room, next);
      const theirs = findProblems(LIVING, given, room).doorways;
      const ours = doorsBlocked(LIVING, given, room);
      // A piece with a point inside the floor kept clear is in front of the door, so the code must find it.
      for (const each of ours) expect(theirs, `${run}`).toContainEqual(each);
      // The code may find more: a piece that reaches in less far than the points of the check are apart.
      seen += theirs.length;
      onlyByTheCode += theirs.filter((each) => !ours.some((one) => one.piece === each.piece && one.door === each.door)).length;
    }
    expect(seen).toBeGreaterThan(20);
    expect(onlyByTheCode / seen).toBeLessThan(0.1);
  });
});
