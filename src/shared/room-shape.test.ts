import { describe, expect, it } from "vitest";
import type { Point } from "./footprint";
import {
  MIN_WALL_M,
  ROOM_SHAPES,
  SHAPE_NAMES,
  SHAPE_WALLS,
  WALL_HINTS,
  defaultShape,
  describeRoomSize,
  floorArea,
  floorParts,
  inwards,
  isOnFloor,
  notFloor,
  parseWall,
  roomCorners,
  roomShapeSchema,
  roomWalls,
  shapeProblems,
  wallFacing,
  type Floor,
  type RoomShape,
  type ShapedKind,
} from "./room-shape";

const SHAPED: ShapedKind[] = ["l_shape", "t_shape", "u_shape", "angled_corner"];

// One room of each shape, with numbers that are easy to follow by hand.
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

const xz = (points: Point[]) => points.map(({ x, z }) => [x, z]);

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

/** Whether a point is strictly inside a convex polygon, whichever way round its corners go: written here, apart from the code under test. */
function insideConvex(p: Point, polygon: Point[]): boolean {
  const sides = polygon.map((a, index) => {
    const b = polygon[(index + 1) % polygon.length];
    return (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
  });
  return sides.every((side) => side > 1e-9) || sides.every((side) => side < -1e-9);
}

describe("roomCorners: the floor of each shape, going round from the back left corner", () => {
  it("is the four corners of the size for a rectangle", () => {
    expect(xz(roomCorners(rectangle))).toEqual([
      [-2, -2.5],
      [2, -2.5],
      [2, 2.5],
      [-2, 2.5],
    ]);
  });

  it("leaves out the back right corner of an L, C wide and B deep", () => {
    expect(xz(roomCorners(lShape))).toEqual([
      [-2, -2.5],
      [0.5, -2.5],
      [0.5, -0.5],
      [2, -0.5],
      [2, 2.5],
      [-2, 2.5],
    ]);
  });

  it("makes a T of a wide part at the back, B deep, and a narrow part, E wide and C from the right wall, to the front", () => {
    expect(xz(roomCorners(tShape))).toEqual([
      [-3, -2.5],
      [3, -2.5],
      [3, -0.5],
      [1, -0.5],
      [1, 2.5],
      [-0.5, 2.5],
      [-0.5, -0.5],
      [-3, -0.5],
    ]);
  });

  it("leaves a gap in the middle of the back of a U, A from the left wall, C wide and B deep", () => {
    expect(xz(roomCorners(uShape))).toEqual([
      [-3, -2.5],
      [-1, -2.5],
      [-1, 0],
      [0.5, 0],
      [0.5, -2.5],
      [3, -2.5],
      [3, 2.5],
      [-3, 2.5],
    ]);
  });

  it("cuts off the back right corner with a slanted wall, from the end of A to the end of C", () => {
    expect(xz(roomCorners(angled))).toEqual([
      [-2, -2.5],
      [1, -2.5],
      [2, -1.5],
      [2, 2.5],
      [-2, 2.5],
    ]);
  });

  it("has no noise from adding up decimals in its corners", () => {
    const room: Floor = { width_m: 4.1, length_m: 3.3, shape: { kind: "t_shape", walls_m: { b: 1.1, c: 1.2, e: 1.7 } } };
    for (const { x, z } of roomCorners(room)) {
      expect(Math.round(x * 1e6) / 1e6).toBe(x);
      expect(Math.round(z * 1e6) / 1e6).toBe(z);
    }
  });

  it.each(ROOMS)("goes round clockwise seen from above for a %s, so the room is on the right of every wall", (_, room) => {
    // With z down the page, a positive sum of these products is clockwise.
    const corners = roomCorners(room);
    const twice = corners.reduce((sum, a, index) => {
      const b = corners[(index + 1) % corners.length];
      return sum + (a.x * b.z - b.x * a.z);
    }, 0);
    expect(twice).toBeGreaterThan(0);
  });
});

describe("roomWalls: the walls, lettered from A", () => {
  it("names the walls of an L from A to F, each as long as from its corner to the next", () => {
    const walls = roomWalls(lShape);

    expect(walls.map((wall) => wall.letter)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(walls.map((wall) => wall.length_m)).toEqual([2.5, 2, 1.5, 3, 4, 5]);
  });

  it("gives the slanted wall its length along the slant", () => {
    expect(roomWalls(angled).map((wall) => wall.length_m)).toEqual([3, 1.414214, 4, 4, 5]);
  });

  it.each(ROOMS)("joins up for a %s: each wall starts where the one before it ends, and the last ends where the first starts", (_, room) => {
    const walls = roomWalls(room);
    walls.forEach((wall, index) => expect(walls[(index + 1) % walls.length].from).toEqual(wall.to));
  });

  it("makes the walls that the user types as long as they were typed", () => {
    const walls = Object.fromEntries(roomWalls(tShape).map((wall) => [wall.letter, wall.length_m]));
    expect([walls.b, walls.c, walls.e]).toEqual([2, 2, 1.5]);
    // And the others follow from them: the narrow part is 3 m long on both sides, the left of the wide part 2.5 m.
    expect([walls.a, walls.d, walls.f, walls.g, walls.h]).toEqual([6, 3, 3, 2.5, 2]);
  });
});

describe("inwards and wallFacing: which way a wall faces", () => {
  it("faces the four walls of a rectangle into the room: the back wall to the front, and so on", () => {
    expect(roomWalls(rectangle).map(wallFacing)).toEqual([0, 270, 180, 90]);
  });

  it("faces the inner walls of an L into the room too", () => {
    const [, b, c] = roomWalls(lShape);
    expect([wallFacing(b), wallFacing(c)]).toEqual([270, 0]);
  });

  it("faces a slanted wall at 45 degrees between the front and the left", () => {
    expect(wallFacing(roomWalls(angled)[1])).toBe(315);
  });

  it.each(ROOMS)("points from every wall of a %s onto the floor, and the other way off it", (_, room) => {
    for (const wall of roomWalls(room)) {
      const middle = { x: (wall.from.x + wall.to.x) / 2, z: (wall.from.z + wall.to.z) / 2 };
      const { x, z } = inwards(wall);
      expect(isOnFloor({ x: middle.x + x * 0.01, z: middle.z + z * 0.01 }, room), wall.letter).toBe(true);
      expect(isOnFloor({ x: middle.x - x * 0.01, z: middle.z - z * 0.01 }, room), wall.letter).toBe(false);
    }
  });
});

describe("floorArea", () => {
  it.each([
    ["rectangle", rectangle, 20],
    ["L-shape", lShape, 20 - 1.5 * 2],
    ["T-shape", tShape, 6 * 2 + 1.5 * 3],
    ["U-shape", uShape, 30 - 1.5 * 2.5],
    ["angled corner", angled, 20 - (1 * 1) / 2],
  ] as const)("is the floor of a %s, without what is not floor", (_, room, area) => {
    expect(floorArea(room)).toBeCloseTo(area, 9);
  });

  it("is the width times the length of a rectangle, exactly as it was before rooms had shapes", () => {
    expect(floorArea({ width_m: 3.25, length_m: 12.5 })).toBe(3.25 * 12.5);
  });
});

describe("notFloor: the parts of the overall rectangle that are not floor", () => {
  it("is nothing for a rectangle", () => {
    expect(notFloor(rectangle)).toEqual([]);
    expect(notFloor(rectangle, 100)).toEqual([]);
  });

  it.each(ROOMS.slice(1))("together with the floor makes the whole rectangle for a %s", (_, room) => {
    const area = (polygon: Point[]) =>
      Math.abs(polygon.reduce((sum, a, index) => sum + (a.x * polygon[(index + 1) % polygon.length].z - polygon[(index + 1) % polygon.length].x * a.z), 0)) / 2;
    const missing = notFloor(room).reduce((sum, part) => sum + area(part), 0);
    expect(floorArea(room) + missing).toBeCloseTo(room.width_m * room.length_m, 9);
  });

  it.each(ROOMS.slice(1))("has every point of the rectangle of a %s either on the floor or in a part that is not floor, never both", (_, room) => {
    const next = random(30);
    for (let run = 0; run < 2000; run++) {
      const p = { x: (next() - 0.5) * room.width_m, z: (next() - 0.5) * room.length_m };
      // A random point is never exactly on a wall, so it is one or the other.
      const inPart = notFloor(room).some((part) => insideConvex(p, part));
      expect(isOnFloor(p, room), `${p.x}, ${p.z}`).toBe(!inPart);
    }
  });

  it.each(ROOMS.slice(1))("reaches out past the outer walls of a %s with a reach, and is the same inside the rectangle", (_, room) => {
    const near = notFloor(room);
    const far = notFloor(room, 100);
    const next = random(31);
    for (let run = 0; run < 2000; run++) {
      const p = { x: (next() - 0.5) * room.width_m, z: (next() - 0.5) * room.length_m };
      expect(far.some((part) => insideConvex(p, part)), `${p.x}, ${p.z}`).toBe(near.some((part) => insideConvex(p, part)));
    }
    // A point well out past the corner that is not floor is in it.
    const outside = { L: { x: 5, z: -5 }, T: { x: 5, z: 5 }, U: { x: -0.25, z: -5 }, angled: { x: 5, z: -5 } };
    const kind = room.shape!.kind;
    const p = kind === "l_shape" ? outside.L : kind === "t_shape" ? outside.T : kind === "u_shape" ? outside.U : outside.angled;
    expect(far.some((part) => insideConvex(p, part))).toBe(true);
  });
});

describe("notFloor of a slanted wall, reaching out", () => {
  it("is the whole of the floor's plane past the wall, as far as the reach goes, along the wall and away from it", () => {
    // The slanted wall runs from (1, -2.5) to (2, -1.5), so past it is where x - z > 3.5.
    const far = notFloor(angled, 100);
    const next = random(32);
    for (let run = 0; run < 3000; run++) {
      const p = { x: (next() - 0.5) * 40, z: (next() - 0.5) * 40 };
      const past = p.x - p.z - 3.5;
      if (Math.abs(past) < 1e-6) continue;
      expect(far.some((part) => insideConvex(p, part)), `${p.x}, ${p.z}`).toBe(past > 0);
    }
  });
});

describe("floorParts: the biggest boxes that are all floor", () => {
  it.each(ROOMS.filter(([, room]) => room.shape?.kind !== "angled_corner"))("are all floor, and hold all the floor, of a %s", (_, room) => {
    const parts = floorParts(room);
    const next = random(40);
    for (const part of parts) {
      for (let run = 0; run < 300; run++) {
        const p = { x: part.minX + next() * (part.maxX - part.minX), z: part.minZ + next() * (part.maxZ - part.minZ) };
        expect(isOnFloor(p, room), `${p.x}, ${p.z}`).toBe(true);
      }
    }
    for (let run = 0; run < 2000; run++) {
      const p = { x: (next() - 0.5) * room.width_m, z: (next() - 0.5) * room.length_m };
      if (!isOnFloor(p, room)) continue;
      expect(parts.some((part) => p.x >= part.minX && p.x <= part.maxX && p.z >= part.minZ && p.z <= part.maxZ), `${p.x}, ${p.z}`).toBe(true);
    }
  });

  it("is the arm and the front part of an L", () => {
    expect(floorParts(lShape)).toEqual([
      { minX: -2, maxX: 0.5, minZ: -2.5, maxZ: 2.5 },
      { minX: -2, maxX: 2, minZ: -0.5, maxZ: 2.5 },
    ]);
  });
});

describe("isOnFloor", () => {
  it("counts a point on a wall or at a corner as on the floor, and the middle of the missing corner of an L as not", () => {
    expect(isOnFloor({ x: 0.5, z: -1.5 }, lShape)).toBe(true); // on wall B
    expect(isOnFloor({ x: 0.5, z: -0.5 }, lShape)).toBe(true); // the inner corner
    expect(isOnFloor({ x: 1.25, z: -1.5 }, lShape)).toBe(false);
    expect(isOnFloor({ x: 1.25, z: 1 }, lShape)).toBe(true);
    expect(isOnFloor({ x: 2.01, z: 1 }, lShape)).toBe(false);
  });
});

describe("shapeProblems: walls that do not fit the room", () => {
  it("has nothing to say about a rectangle", () => {
    expect(shapeProblems(rectangle)).toEqual([]);
  });

  it.each(ROOMS)("has nothing to say about the %s of these tests", (_, room) => {
    expect(shapeProblems(room)).toEqual([]);
  });

  it("lets a wall of an L be as long as leaves 10 cm for the wall next to it, and not a centimetre more", () => {
    const l = (b: number, c: number): Floor => ({ width_m: 4, length_m: 5, shape: { kind: "l_shape", walls_m: { b, c } } });

    expect(shapeProblems(l(4.9, 3.9))).toEqual([]);
    expect(shapeProblems(l(4.91, 3.91))).toEqual([
      { wall: "b", message: "Wall B must be at most 4.9 m, because the room is 5 m long." },
      { wall: "c", message: "Wall C must be at most 3.9 m, because the room is 4 m wide." },
    ]);
  });

  it("tells a T whose two walls across are too wide together at the second of them, E", () => {
    const t = (c: number, e: number): Floor => ({ width_m: 6, length_m: 5, shape: { kind: "t_shape", walls_m: { b: 2, c, e } } });

    expect(shapeProblems(t(3, 2.9))).toEqual([]);
    expect(shapeProblems(t(3, 3))).toEqual([{ wall: "e", message: "Walls C and E together must be at most 5.9 m, because the room is 6 m wide." }]);
  });

  it("tells a U whose gap is too deep at B, and whose walls across are too wide together at C", () => {
    const u: Floor = { width_m: 6, length_m: 5, shape: { kind: "u_shape", walls_m: { a: 3, b: 5, c: 3 } } };

    expect(shapeProblems(u)).toEqual([
      { wall: "b", message: "Wall B must be at most 4.9 m, because the room is 5 m long." },
      { wall: "c", message: "Walls A and C together must be at most 5.9 m, because the room is 6 m wide." },
    ]);
  });

  it("asks an angled corner to leave room for the slanted wall at both ends", () => {
    const corner: Floor = { width_m: 4, length_m: 5, shape: { kind: "angled_corner", walls_m: { a: 4, c: 5 } } };

    expect(shapeProblems(corner)).toEqual([
      { wall: "a", message: "Wall A must be at most 3.9 m, because the room is 4 m wide." },
      { wall: "c", message: "Wall C must be at most 4.9 m, because the room is 5 m long." },
    ]);
  });
});

describe("defaultShape: the walls a shape starts with", () => {
  it("makes plain shapes in a room of 4 x 5 m, rounded to 10 cm", () => {
    expect(defaultShape("l_shape", 4, 5)).toEqual({ kind: "l_shape", walls_m: { b: 2, c: 1.6 } });
    expect(defaultShape("t_shape", 4, 5)).toEqual({ kind: "t_shape", walls_m: { b: 2, c: 1.2, e: 1.6 } });
    expect(defaultShape("u_shape", 4, 5)).toEqual({ kind: "u_shape", walls_m: { a: 1.2, b: 2, c: 1.6 } });
    // The same off the back wall and the right wall, 1.4 m, so the slanted wall is at 45 degrees.
    expect(defaultShape("angled_corner", 4, 5)).toEqual({ kind: "angled_corner", walls_m: { a: 2.6, c: 3.6 } });
  });

  it("fits every room there can be, with no wall shorter than the shortest there may be", () => {
    const sizes = [1, 1.2, 1.5, 2, 3.25, 4, 5, 7.5, 12, 19.9, 20];
    for (const kind of SHAPED) {
      for (const width_m of sizes) {
        for (const length_m of sizes) {
          const room = { width_m, length_m, shape: defaultShape(kind, width_m, length_m) };
          const where = `${kind} ${width_m} x ${length_m}`;
          expect(roomShapeSchema.safeParse(room.shape).success, where).toBe(true);
          expect(shapeProblems(room), where).toEqual([]);
          for (const wall of roomWalls(room)) expect(wall.length_m, `${where} ${wall.letter}`).toBeGreaterThanOrEqual(MIN_WALL_M - 1e-9);
        }
      }
    }
  });
});

describe("parseWall: what the user typed for a wall", () => {
  it.each([
    ["1.5", 1.5],
    ["1,5", 1.5],
    [" 2 ", 2],
    ["0.1", 0.1],
    ["20", 20],
  ])("reads %j as %d m", (text, value) => {
    expect(parseWall("b", text)).toEqual({ ok: true, value });
  });

  it.each([
    ["", "Enter the length of wall C in metres."],
    ["  ", "Enter the length of wall C in metres."],
    ["abc", "Wall C must be a number, for example 1.5."],
    ["1.5 m", "Wall C must be a number, for example 1.5."],
    ["0.05", "Wall C must be between 0.1 and 20 m."],
    ["20.5", "Wall C must be between 0.1 and 20 m."],
  ])("says what is wrong with %j", (text, message) => {
    expect(parseWall("c", text)).toEqual({ ok: false, message });
  });
});

describe("the shapes there are", () => {
  it("are the rectangle and four others, each with a name", () => {
    expect(ROOM_SHAPES).toEqual(["rectangle", "l_shape", "t_shape", "u_shape", "angled_corner"]);
    expect(Object.keys(SHAPE_NAMES)).toEqual([...ROOM_SHAPES]);
  });

  it.each(SHAPED)("asks for the walls of a %s that its schema has, each with a hint", (kind) => {
    const walls = Object.fromEntries(SHAPE_WALLS[kind].map((wall) => [wall, 1]));

    expect(roomShapeSchema.safeParse({ kind, walls_m: walls }).success).toBe(true);
    for (const left of SHAPE_WALLS[kind]) {
      const without = Object.fromEntries(Object.entries(walls).filter(([wall]) => wall !== left));
      expect(roomShapeSchema.safeParse({ kind, walls_m: without }).success, left).toBe(false);
    }
    for (const wall of SHAPE_WALLS[kind]) expect(WALL_HINTS[kind][wall], wall).toBeTruthy();
  });

  it("does not have a shape for a rectangle, which needs none", () => {
    expect(roomShapeSchema.safeParse({ kind: "rectangle", walls_m: {} }).success).toBe(false);
  });
});

describe("describeRoomSize", () => {
  it("says the size of a rectangle as it always has", () => {
    expect(describeRoomSize({ width_m: 6, length_m: 4.5, height_m: 2.5 })).toBe("6 × 4.5 m, 2.5 m high");
  });

  it("says the shape, the overall size and the floor of any other room", () => {
    const shape: RoomShape = { kind: "l_shape", walls_m: { b: 2, c: 1.5 } };
    expect(describeRoomSize({ width_m: 4, length_m: 5, height_m: 2.5, shape })).toBe("L-shape, 4 × 5 m overall, 17 m² of floor, 2.5 m high");
  });
});
