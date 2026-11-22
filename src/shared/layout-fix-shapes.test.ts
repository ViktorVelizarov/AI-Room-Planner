import { describe, expect, it } from "vitest";
import { footprintCorners, overlapArea, type Point } from "./footprint";
import { typicalItem, type FurnitureLabel } from "./furniture";
import { floorCoverage, footprintOf, isRug, type Pose } from "./layout";
import { FIX_ATTEMPTS, findProblems, fixLayout, isValid, placeNearest, repair, type Floor, type Piece } from "./layout-fix";
import { roomCorners, type Room } from "./room-shape";

// US-30 with US-22 AC1 and AC2: in a room that is not a rectangle, what `fixLayout` calls fine is looked at again by
// checks that share no code with its own (the footprint check, `outsideRoom` and `intoPolygon`): the exact area that
// two pieces have in common, and whether each piece is inside the outline of the room, by its corners and the walls.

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

const TOLERANCE = 1e-6;

/** Which side of the line from `a` to `b` a point is on: positive on one side, negative on the other, 0 on it. */
const side = (a: Point, b: Point, p: Point) => (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);

/** Whether a point is inside the outline or on it, by counting the walls that a line to the right of it crosses, and by its distance to each wall. */
function inOutline(p: Point, outline: Point[]): boolean {
  for (let i = 0; i < outline.length; i++) {
    const [a, b] = [outline[i], outline[(i + 1) % outline.length]];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const along = ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / length;
    if (Math.abs(side(a, b, p)) / length <= TOLERANCE && along >= -TOLERANCE && along <= length + TOLERANCE) return true;
  }
  let crossings = 0;
  for (let i = 0; i < outline.length; i++) {
    const [a, b] = [outline[i], outline[(i + 1) % outline.length]];
    if (a.z > p.z !== b.z > p.z && p.x < a.x + ((p.z - a.z) * (b.x - a.x)) / (b.z - a.z)) crossings++;
  }
  return crossings % 2 === 1;
}

/** Whether two segments cross each other properly, each going through the other, not only touching. */
function cross(a: Point, b: Point, c: Point, d: Point): boolean {
  const [d1, d2, d3, d4] = [side(c, d, a), side(c, d, b), side(a, b, c), side(a, b, d)];
  return d1 * d2 < -1e-9 && d3 * d4 < -1e-9;
}

/**
 * The pieces that are not wholly inside the room, by a check of its own: a footprint is inside the outline when all its
 * corners are, no corner of the room is inside it, and no wall crosses one of its sides.
 */
function outsideOutline(pieces: readonly Piece[], poses: readonly Pose[], room: Floor): number[] {
  const outline = roomCorners(room);
  return pieces.flatMap((piece, index) => {
    const corners = footprintCorners(footprintOf(piece, poses[index]));
    const strictlyInside = (p: Point) => corners.every((a, k) => side(a, corners[(k + 1) % 4], p) > 1e-6);
    const out =
      corners.some((corner) => !inOutline(corner, outline)) ||
      outline.some((corner) => strictlyInside(corner)) ||
      corners.some((a, k) => outline.some((c, w) => cross(a, corners[(k + 1) % 4], c, outline[(w + 1) % outline.length])));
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

const piece = (label: FurnitureLabel, width_cm: number, depth_cm: number): Piece => ({ ...typicalItem(label), label, width_cm, depth_cm });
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
const STUDY: Piece[] = [piece("desk", 120, 60), piece("office_chair", 60, 60), piece("dining_table", 160, 90), ...Array.from({ length: 4 }, () => piece("dining_chair", 45, 50))];

// `atLeastFine` is the part of the layouts that is made fine at least, a little under what was seen (every one of the 120, in
// each room, with the first attempt). `full` rooms are covered 45% to 60%, the others under 40%.
type Case = { name: string; room: Room; pieces: Piece[]; atLeastFine: number; full?: boolean };
const CASES: Case[] = [
  { name: "L-shape, 5 x 4 m", room: { width_m: 5, length_m: 4, height_m: 2.5, shape: { kind: "l_shape", walls_m: { b: 2, c: 2 } } }, pieces: LIVING, atLeastFine: 0.95 },
  { name: "T-shape, 6 x 5 m", room: { width_m: 6, length_m: 5, height_m: 2.5, shape: { kind: "t_shape", walls_m: { b: 2, c: 2, e: 1.5 } } }, pieces: LIVING, atLeastFine: 0.95 },
  { name: "U-shape, 6 x 5 m", room: { width_m: 6, length_m: 5, height_m: 2.5, shape: { kind: "u_shape", walls_m: { a: 2, b: 2, c: 1.5 } } }, pieces: [...LIVING, ...STUDY], atLeastFine: 0.95 },
  { name: "angled corner, 4 x 5 m", room: { width_m: 4, length_m: 5, height_m: 2.5, shape: { kind: "angled_corner", walls_m: { a: 2.6, c: 3.6 } } }, pieces: LIVING, atLeastFine: 0.95 },
  { name: "full L-shape, 4 x 4 m", room: { width_m: 4, length_m: 4, height_m: 2.5, shape: { kind: "l_shape", walls_m: { b: 1.5, c: 1.5 } } }, pieces: [...LIVING, ...STUDY], atLeastFine: 0.95, full: true },
  { name: "full T-shape, 6 x 4 m", room: { width_m: 6, length_m: 4, height_m: 2.5, shape: { kind: "t_shape", walls_m: { b: 2, c: 2, e: 2 } } }, pieces: [...LIVING, ...STUDY], atLeastFine: 0.95, full: true },
];

/** Any layout at all, in the overall rectangle, which may put a piece in the part that is not floor: mostly square to the walls, some at an angle. */
function anyLayout(pieces: readonly Piece[], room: Floor, next: () => number): Pose[] {
  return pieces.map(() => ({
    x_m: Math.round((next() - 0.5) * room.width_m * 1000) / 1000,
    z_m: Math.round((next() - 0.5) * room.length_m * 1000) / 1000,
    rotation_deg: next() < 0.75 ? Math.floor(next() * 4) * 90 : Math.round(next() * 3600) / 10,
  }));
}

describe("the check of these tests", () => {
  const { room } = CASES[0];

  it("sees a piece in the missing corner, one through the inner corner, and none that is on the floor", () => {
    const sofa = [LIVING[0]];
    expect(outsideOutline(sofa, [{ x_m: 1.4, z_m: -1, rotation_deg: 0 }], room)).toEqual([0]);
    // On the floor of the arm and of the front part at once, across the inner corner: 2 m wide, its right end past x = 0.5 at the back.
    expect(outsideOutline(sofa, [{ x_m: 0, z_m: 0.2, rotation_deg: 0 }], room)).toEqual([0]);
    expect(outsideOutline(sofa, [{ x_m: -0.5, z_m: 1.5, rotation_deg: 0 }], room)).toEqual([]);
    expect(outsideOutline(sofa, [{ x_m: -1, z_m: -1, rotation_deg: 90 }], room)).toEqual([]);
  });
});

describe.each(CASES)("fixLayout in a room that is not a rectangle: $name", ({ room, pieces, atLeastFine, full }) => {
  const RUNS = 120;

  it(full ? "is full, but not so full that a layout is refused" : "has plenty of floor", () => {
    const coverage = floorCoverage({ room, furniture: pieces.map((each) => ({ ...typicalItem(each.label), ...each })) });
    if (full) expect([coverage > 0.45, coverage < 0.6]).toEqual([true, true]);
    else expect(coverage).toBeLessThan(0.4);
  });

  it("never calls a layout fine that has pieces in each other, or out of the room, and makes most of them fine", () => {
    const next = random(30);
    let fine = 0;
    let neededFixing = 0;
    const fineIn = [0, 0, 0, 0];
    for (let run = 0; run < RUNS; run++) {
      const given = anyLayout(pieces, room, next);
      if (!isValid(findProblems(pieces, given, room))) neededFixing++;

      const result = fixLayout(pieces, given, room);

      expect(result.poses, `${run}`).toHaveLength(pieces.length);
      if (result.ok) {
        fine++;
        fineIn[result.attempts]++;
        expect(isValid(findProblems(pieces, result.poses, room)), `${run}`).toBe(true);
        expect(outsideOutline(pieces, result.poses, room), `${run}`).toEqual([]);
        expect(sharedFloor(pieces, result.poses), `${run}`).toEqual([]);
      } else {
        expect(result.attempts, `${run}`).toBe(FIX_ATTEMPTS);
        expect(isValid(findProblems(pieces, result.poses, room)), `${run}`).toBe(false);
      }
    }
    expect(neededFixing).toBeGreaterThan(RUNS * 0.9);
    expect(fineIn[0]).toBe(0);
    expect(fine / RUNS).toBeGreaterThanOrEqual(atLeastFine);
  }, 120_000);

  it("finds what the check of these tests finds on any layout: a piece out of the room is out of it for both", () => {
    const next = random(31);
    for (let run = 0; run < 300; run++) {
      const given = anyLayout(pieces, room, next);
      const found = findProblems(pieces, given, room).outside.map(({ piece: index }) => index);
      expect(found, `${run}`).toEqual(outsideOutline(pieces, given, room));
    }
  });
});

describe("pieces put in the part of the room that is not floor", () => {
  const { room } = CASES[0];

  it("are found to stick out of the room", () => {
    const problems = findProblems([LIVING[2]], [{ x_m: 1.5, z_m: -1, rotation_deg: 0 }], room);
    expect(problems.outside.map(({ piece: index }) => index)).toEqual([0]);
  });

  it("are moved onto the floor, near where they were put, and said to have been moved", () => {
    // The coffee table in the missing corner, the sofa against the front wall.
    const given: Pose[] = [
      { x_m: 1.5, z_m: -1, rotation_deg: 0 },
      { x_m: -0.5, z_m: 1.53, rotation_deg: 180 },
    ];
    const pieces = [LIVING[2], LIVING[0]];

    const result = fixLayout(pieces, given, room);

    expect(result.ok).toBe(true);
    expect(result.adjusted).toEqual([0]);
    expect(outsideOutline(pieces, result.poses, room)).toEqual([]);
    // The nearest floor is just in front of the missing corner.
    expect(Math.hypot(result.poses[0].x_m - 1.5, result.poses[0].z_m + 1)).toBeLessThan(1.5);
  });

  it("move a rug onto the floor too, though other pieces may stand on it", () => {
    const rug = LIVING[7];
    const { poses } = placeNearest([rug], [{ x_m: 1.5, z_m: -1.2, rotation_deg: 0 }], room);

    expect(outsideOutline([rug], poses, room)).toEqual([]);
  });
});

describe("fixLayout on pieces that cannot fit in a room that is not a rectangle", () => {
  it("never calls the layout fine, whatever it is given, and has used up its attempts", () => {
    // Four beds of 1.6 x 2 m cover 12.8 m2, and an L of 4 x 4 m without a corner of 2 x 2 m has 12 m2 of floor.
    const beds = Array.from({ length: 4 }, () => piece("bed", 160, 200));
    const room: Floor = { width_m: 4, length_m: 4, shape: { kind: "l_shape", walls_m: { b: 2, c: 2 } } };
    const next = random(8);

    for (let run = 0; run < 3; run++) {
      const result = fixLayout(beds, anyLayout(beds, room, next), room);

      expect(result.ok, `${run}`).toBe(false);
      expect(result.attempts, `${run}`).toBe(FIX_ATTEMPTS);
      expect(isValid(findProblems(beds, result.poses, room)), `${run}`).toBe(false);
    }
  }, 120_000);
});

describe("repair and placeNearest in a room that is not a rectangle", () => {
  it("pushes a piece that reaches into the part that is not floor back out of it, the shortest way, to the gap of a wall", () => {
    // The L of 5 x 4 m without x from 0.5 to 2.5 and z from -2 to 0. One table reaches 10 cm into it from the left, one 20 cm from the front.
    const { room } = CASES[0];
    const table = LIVING[2];
    const { poses } = repair(
      [table, table],
      [
        { x_m: 0.1, z_m: -1.2, rotation_deg: 0 },
        { x_m: 1.5, z_m: 0.1, rotation_deg: 0 },
      ],
      room,
    );

    expect([poses[0].x_m, poses[0].z_m]).toEqual([expect.closeTo(-0.02, 9), expect.closeTo(-1.2, 9)]);
    expect([poses[1].x_m, poses[1].z_m]).toEqual([expect.closeTo(1.5, 9), expect.closeTo(0.32, 9)]);
  });

  it("lets a rug that has to be looked for a place for lie under a piece that stands there already", () => {
    // 4 x 5 m without a back right corner of 1 x 2.5 m. The rug, 3.4 x 1.6 m, is wider than the arm (3 m), so pulled out of
    // the corner to the left it goes through the left wall, and is looked for a place for: only the front part holds it, under the bed.
    const room: Floor = { width_m: 4, length_m: 5, shape: { kind: "l_shape", walls_m: { b: 2.5, c: 1 } } };
    const [bed, rug] = [piece("bed", 220, 250), piece("rug", 160, 340)];
    const rugPose = { x_m: 1, z_m: -1.5, rotation_deg: 90 };

    const alone = placeNearest([rug], [rugPose], room).poses[0];
    const underBed = placeNearest([bed, rug], [{ x_m: -0.8, z_m: 0, rotation_deg: 0 }, rugPose], room).poses[1];

    expect(outsideOutline([rug], [alone], room)).toEqual([]);
    expect(underBed).toEqual(alone);
  });
});

describe("a piece that fits only the other way round", () => {
  const rug = piece("rug", 160, 230);

  it("is turned a quarter in a room that is not a rectangle, and said to have been moved", () => {
    // The wide part of the T is 2 m deep and the narrow part 1.5 m wide, so the rug of 1.6 x 2.3 m fits only across the wide part.
    const room = CASES[1].room;
    const result = fixLayout([rug], [{ x_m: 0, z_m: -1.3, rotation_deg: 0 }], room);

    expect(result.ok).toBe(true);
    expect([90, 270]).toContain(result.poses[0].rotation_deg);
    expect(result.adjusted).toEqual([0]);
    expect(outsideOutline([rug], result.poses, room)).toEqual([]);
  });

  it("is not turned in a rectangle, where the rule of US-22 is kept as it was: only a piece at an angle is turned, to the nearest quarter", () => {
    const sofa = piece("sofa", 250, 90);
    const result = fixLayout([sofa], [{ x_m: 0, z_m: 0, rotation_deg: 0 }], { width_m: 2, length_m: 4 });

    expect(result.ok).toBe(false);
    expect(result.poses[0].rotation_deg).toBe(0);
  });
});
