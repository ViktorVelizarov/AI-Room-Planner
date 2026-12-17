import { z } from "zod";
import type { Point } from "./footprint";
import { readDecimal, type NumberCheck } from "./numbers";
import type { Opening } from "./openings";
import { formatMetres, type RoomSize } from "./room";

/**
 * The shape of a room (US-30). A room is a rectangle unless the user chose another shape, and then it
 * is that rectangle with a part of it that is not floor: the back right corner (an L), the two front
 * corners (a T), a gap in the middle of the back (a U), or the back right corner cut off by a slanted
 * wall. `width_m` and `length_m` are always the overall size, the rectangle that the shape fits in, so
 * the axes stay those of every other part of the app: the origin is the middle of that rectangle, x runs
 * across it towards the right and z along it towards the front. A rectangle has no `shape` at all, so a
 * room description of a rectangle is the same as it was before rooms had shapes.
 *
 * The walls are lettered going round the room seen from above, with the back at the top, as the
 * outline of the room size step draws it: A is the back wall that starts at the back left corner, and
 * the letters go on clockwise. Of each shape the user types the width, the length and a few walls
 * (`SHAPE_WALLS`), and the other walls follow from them, so the walls always meet.
 */

export const ROOM_SHAPES = ["rectangle", "l_shape", "t_shape", "u_shape", "angled_corner"] as const;
export type RoomShapeKind = (typeof ROOM_SHAPES)[number];

/** The shortest a wall may be, in metres: a shorter one is not a wall but a crack. */
export const MIN_WALL_M = 0.1;
/** The longest a wall may be, in metres, which is as long as a room may be. */
export const MAX_WALL_M = 20;

const wallSchema = z.number().min(MIN_WALL_M).max(MAX_WALL_M);

/**
 * The shape of a room that is not a rectangle: which shape, and the length in metres of the walls of it
 * that the user types. Whether the walls fit the width and the length of the room is checked with the
 * room (`shapeProblems`), since a shape alone does not know them.
 */
export const roomShapeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("l_shape"), walls_m: z.object({ b: wallSchema, c: wallSchema }) }),
  z.object({ kind: z.literal("t_shape"), walls_m: z.object({ b: wallSchema, c: wallSchema, e: wallSchema }) }),
  z.object({ kind: z.literal("u_shape"), walls_m: z.object({ a: wallSchema, b: wallSchema, c: wallSchema }) }),
  z.object({ kind: z.literal("angled_corner"), walls_m: z.object({ a: wallSchema, c: wallSchema }) }),
]);

export type RoomShape = z.infer<typeof roomShapeSchema>;
/** The shapes that are not a rectangle, which are the ones a room has a `shape` for. */
export type ShapedKind = RoomShape["kind"];

/** A room: its overall size, its shape if it is not a rectangle, and its doors and windows if it has any (US-31). */
export type Room = RoomSize & { shape?: RoomShape; openings?: Opening[] };
/**
 * What the floor that furniture may stand on depends on: the overall size and the shape, not the height,
 * and the doors, since the floor in front of a door is kept clear (US-31).
 */
export type Floor = Pick<Room, "width_m" | "length_m" | "shape" | "openings">;

export const WALL_LETTERS = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
export type WallLetter = (typeof WALL_LETTERS)[number];

/** The walls of each shape whose length the user types, in the order of their letters. */
export const SHAPE_WALLS: Record<ShapedKind, readonly WallLetter[]> = {
  l_shape: ["b", "c"],
  t_shape: ["b", "c", "e"],
  u_shape: ["a", "b", "c"],
  angled_corner: ["a", "c"],
};

/** What each shape is called where the user chooses it. */
export const SHAPE_NAMES: Record<RoomShapeKind, string> = {
  rectangle: "Rectangle",
  l_shape: "L-shape",
  t_shape: "T-shape",
  u_shape: "U-shape",
  angled_corner: "Angled corner",
};

/** Where each wall that the user types is, in a few words, for the field of that wall. */
export const WALL_HINTS: Record<ShapedKind, Partial<Record<WallLetter, string>>> = {
  l_shape: { b: "Inner wall, along the length", c: "Inner wall, across the width" },
  t_shape: { b: "Right wall of the wide part", c: "Inner wall on the right", e: "Front wall of the narrow part" },
  u_shape: { a: "Back wall of the left part", b: "Inner wall, along the length", c: "Inner wall, across the width" },
  angled_corner: { a: "Straight part of the back wall", c: "Straight part of the right wall" },
};

/** A wall of the room seen from above: from one corner to the next, going round clockwise. */
export type Wall = { letter: WallLetter; from: Point; to: Point; length_m: number };

/** An area with sides along x and z, in metres from the middle of the room. */
export type Box = { minX: number; maxX: number; minZ: number; maxZ: number };

/** A length or a place without the noise of adding up decimals: 3.0000000000000004 is 3. */
const clean = (metres: number) => Math.round(metres * 1e6) / 1e6;

const point = (x: number, z: number): Point => ({ x: clean(x), z: clean(z) });

/** The four corners of a box, going round it as the corners of a room go: back left, back right, front right, front left. */
const boxCorners = ({ minX, maxX, minZ, maxZ }: Box): Point[] => [point(minX, minZ), point(maxX, minZ), point(maxX, maxZ), point(minX, maxZ)];

/** Where the sides of the overall rectangle are: x0 left, x1 right, z0 back, z1 front. */
const sides = ({ width_m, length_m }: Floor) => ({ x0: -width_m / 2, x1: width_m / 2, z0: -length_m / 2, z1: length_m / 2 });

/**
 * The corners of the floor, going round it clockwise seen from above (from the back left corner along
 * the back wall towards the right), so that wall A runs from the first corner to the second.
 */
export function roomCorners(room: Floor): Point[] {
  const { x0, x1, z0, z1 } = sides(room);
  const { shape } = room;
  if (!shape) return boxCorners({ minX: x0, maxX: x1, minZ: z0, maxZ: z1 });
  switch (shape.kind) {
    case "l_shape": {
      // The back right corner is missing: C wide and B deep.
      const { b, c } = shape.walls_m;
      return [point(x0, z0), point(x1 - c, z0), point(x1 - c, z0 + b), point(x1, z0 + b), point(x1, z1), point(x0, z1)];
    }
    case "t_shape": {
      // A wide part at the back, B deep, and a narrower part, E wide, that reaches to the front, C from the right wall.
      const { b, c, e } = shape.walls_m;
      return [
        point(x0, z0),
        point(x1, z0),
        point(x1, z0 + b),
        point(x1 - c, z0 + b),
        point(x1 - c, z1),
        point(x1 - c - e, z1),
        point(x1 - c - e, z0 + b),
        point(x0, z0 + b),
      ];
    }
    case "u_shape": {
      // A gap in the middle of the back, C wide and B deep, A from the left wall.
      const { a, b, c } = shape.walls_m;
      return [
        point(x0, z0),
        point(x0 + a, z0),
        point(x0 + a, z0 + b),
        point(x0 + a + c, z0 + b),
        point(x0 + a + c, z0),
        point(x1, z0),
        point(x1, z1),
        point(x0, z1),
      ];
    }
    case "angled_corner": {
      // The back right corner is cut off by a slanted wall, from the end of A on the back wall to the end of C on the right wall.
      const { a, c } = shape.walls_m;
      return [point(x0, z0), point(x0 + a, z0), point(x1, z1 - c), point(x1, z1), point(x0, z1)];
    }
  }
}

/** The walls of the room, lettered from A, going round it as the corners do. */
export function roomWalls(room: Floor): Wall[] {
  const corners = roomCorners(room);
  return corners.map((from, index) => {
    const to = corners[(index + 1) % corners.length];
    return { letter: WALL_LETTERS[index], from, to, length_m: clean(Math.hypot(to.x - from.x, to.z - from.z)) };
  });
}

/** The direction, along the floor, from a wall straight into the room. */
export function inwards({ from, to }: Pick<Wall, "from" | "to">): Point {
  const length = Math.hypot(to.x - from.x, to.z - from.z);
  // Going round clockwise seen from above (z down the page), the room is on the right hand of each wall.
  return { x: -(to.z - from.z) / length, z: (to.x - from.x) / length };
}

/**
 * The turn, in degrees from 0 up to 360, of a piece that stands with its back to the wall: it faces
 * into the room. It is the rule of a layout (0 faces the front, +z, and 90 the right, +x), and also the
 * turn about the vertical axis that makes a flat wall in Three.js face into the room.
 */
export function wallFacing(wall: Pick<Wall, "from" | "to">): number {
  const { x, z } = inwards(wall);
  const degrees = Math.round(((Math.atan2(x, z) * 180) / Math.PI) * 1e6) / 1e6;
  return ((degrees % 360) + 360) % 360;
}

/** The area of the floor in square metres: the overall size less the part that is not floor. */
export function floorArea(room: Floor): number {
  if (!room.shape) return room.width_m * room.length_m;
  const corners = roomCorners(room);
  let twice = 0;
  corners.forEach((corner, index) => {
    const next = corners[(index + 1) % corners.length];
    twice += corner.x * next.z - next.x * corner.z;
  });
  return clean(Math.abs(twice) / 2);
}

/**
 * The parts of the overall rectangle that are not floor, each a convex polygon. With a `reach` they go
 * that far out past the outer walls as well, so that a piece that is in one is nearer to the floor than
 * to the far side of it, and the shortest way out of it is into the room; the parts inside the rectangle
 * stay the same. A rectangle has none.
 */
export function notFloor(room: Floor, reach = 0): Point[][] {
  const { x0, x1, z0, z1 } = sides(room);
  const { shape } = room;
  if (!shape) return [];
  switch (shape.kind) {
    case "l_shape": {
      const { b, c } = shape.walls_m;
      return [boxCorners({ minX: x1 - c, maxX: x1 + reach, minZ: z0 - reach, maxZ: z0 + b })];
    }
    case "t_shape": {
      const { b, c, e } = shape.walls_m;
      return [
        boxCorners({ minX: x0 - reach, maxX: x1 - c - e, minZ: z0 + b, maxZ: z1 + reach }),
        boxCorners({ minX: x1 - c, maxX: x1 + reach, minZ: z0 + b, maxZ: z1 + reach }),
      ];
    }
    case "u_shape": {
      const { a, b, c } = shape.walls_m;
      return [boxCorners({ minX: x0 + a, maxX: x0 + a + c, minZ: z0 - reach, maxZ: z0 + b })];
    }
    case "angled_corner": {
      const { a, c } = shape.walls_m;
      // The same corners as the floor's, so that the floor and what is not floor meet exactly.
      const start = point(x0 + a, z0);
      const end = point(x1, z1 - c);
      if (reach === 0) return [[start, point(x1, z0), end]];
      // Past the slanted wall, out to `reach` from it and along it: a half of the floor's plane, cut down to a polygon.
      const length = Math.hypot(end.x - start.x, end.z - start.z);
      const along = { x: (end.x - start.x) / length, z: (end.z - start.z) / length };
      const out = { x: -inwards({ from: start, to: end }).x, z: -inwards({ from: start, to: end }).z };
      const first = { x: start.x - reach * along.x, z: start.z - reach * along.z };
      const last = { x: end.x + reach * along.x, z: end.z + reach * along.z };
      return [[first, last, { x: last.x + reach * out.x, z: last.z + reach * out.z }, { x: first.x + reach * out.x, z: first.z + reach * out.z }]];
    }
  }
}

/**
 * The biggest boxes, with sides along x and z, that are all floor. A box with sides along x and z is in
 * the room only if it is inside one of them, which makes them the places to look for one; for a room
 * with a slanted wall the box is the whole rectangle, and what is past the wall is left to be checked.
 */
export function floorParts(room: Floor): Box[] {
  const { x0, x1, z0, z1 } = sides(room);
  const { shape } = room;
  const whole = { minX: x0, maxX: x1, minZ: z0, maxZ: z1 };
  if (!shape) return [whole];
  switch (shape.kind) {
    case "l_shape": {
      const { b, c } = shape.walls_m;
      return [
        { ...whole, maxX: clean(x1 - c) },
        { ...whole, minZ: clean(z0 + b) },
      ];
    }
    case "t_shape": {
      const { b, c, e } = shape.walls_m;
      return [
        { ...whole, maxZ: clean(z0 + b) },
        { ...whole, minX: clean(x1 - c - e), maxX: clean(x1 - c) },
      ];
    }
    case "u_shape": {
      const { a, b, c } = shape.walls_m;
      return [
        { ...whole, maxX: clean(x0 + a) },
        { ...whole, minX: clean(x0 + a + c) },
        { ...whole, minZ: clean(z0 + b) },
      ];
    }
    case "angled_corner":
      return [whole];
  }
}

/** The shortest distance from a point to a wall, in metres. */
function distanceToWall(p: Point, { from, to }: Pick<Wall, "from" | "to">): number {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const t = Math.max(0, Math.min(1, ((p.x - from.x) * dx + (p.z - from.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(p.x - (from.x + t * dx), p.z - (from.z + t * dz));
}

/** Whether a point is on the floor of the room, counting a point on a wall (within `tolerance` metres) as on it. */
export function isOnFloor(p: Point, room: Floor, tolerance = 1e-9): boolean {
  const corners = roomCorners(room);
  if (roomWalls(room).some((wall) => distanceToWall(p, wall) <= tolerance)) return true;
  // A line from the point towards +x crosses the walls an odd number of times if the point is inside.
  let inside = false;
  for (let i = 0, j = corners.length - 1; i < corners.length; j = i++) {
    const [a, b] = [corners[i], corners[j]];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

/** A wall that does not fit with the size of the room, and why, as a sentence for the user. */
export type ShapeProblem = { wall: WallLetter; message: string };

/**
 * What is wrong with the walls of a shape for a room of this width and length: a wall that leaves
 * another wall shorter than the shortest there may be (`MIN_WALL_M`), or that takes the room apart.
 * Each problem is told at the wall that the user typed last of those it is about, as a sentence that
 * says what the wall may be at most. The width and the length are taken as they are; their own limits
 * are checked with them.
 */
export function shapeProblems({ width_m, length_m, shape }: Floor): ShapeProblem[] {
  if (!shape) return [];
  const most = (dimension: number) => formatMetres(dimension - MIN_WALL_M);
  const tooLong = (total: number, dimension: number) => total > dimension - MIN_WALL_M + 1e-9;
  const wide = `because the room is ${formatMetres(width_m)} m wide`;
  const long = `because the room is ${formatMetres(length_m)} m long`;
  const problems: ShapeProblem[] = [];
  const check = (wall: WallLetter, total: number, dimension: number, subject: string, because: string) => {
    if (tooLong(total, dimension)) problems.push({ wall, message: `${subject} must be at most ${most(dimension)} m, ${because}.` });
  };
  switch (shape.kind) {
    case "l_shape":
      check("b", shape.walls_m.b, length_m, "Wall B", long);
      check("c", shape.walls_m.c, width_m, "Wall C", wide);
      break;
    case "t_shape":
      check("b", shape.walls_m.b, length_m, "Wall B", long);
      check("e", shape.walls_m.c + shape.walls_m.e, width_m, "Walls C and E together", wide);
      break;
    case "u_shape":
      check("b", shape.walls_m.b, length_m, "Wall B", long);
      check("c", shape.walls_m.a + shape.walls_m.c, width_m, "Walls A and C together", wide);
      break;
    case "angled_corner":
      check("a", shape.walls_m.a, width_m, "Wall A", wide);
      check("c", shape.walls_m.c, length_m, "Wall C", long);
      break;
  }
  return problems;
}

/**
 * Reads what the user typed for the length of a wall, as the size fields do: a decimal point or a
 * decimal comma, and a message for the field when it is not a length a wall may have.
 */
export function parseWall(wall: WallLetter, text: string): NumberCheck {
  const name = `Wall ${wall.toUpperCase()}`;
  const typed = text.trim();
  if (typed === "") return { ok: false, message: `Enter the length of wall ${wall.toUpperCase()} in metres.` };
  const value = readDecimal(typed);
  if (value === null) return { ok: false, message: `${name} must be a number, for example 1.5.` };
  if (value < MIN_WALL_M || value > MAX_WALL_M) return { ok: false, message: `${name} must be between ${MIN_WALL_M} and ${MAX_WALL_M} m.` };
  return { ok: true, value };
}

/** A length rounded to 10 cm, and kept between `low` and `high`. */
const tenth = (metres: number, low: number, high: number) => clean(Math.min(high, Math.max(low, Math.round(metres * 10) / 10)));

/**
 * The walls that a shape starts with in a room of this width and length: a shape that is plain to
 * see, which fits the room, rounded to 10 cm. The width and the length must be at least 1 m each.
 */
export function defaultShape(kind: ShapedKind, width_m: number, length_m: number): RoomShape {
  const part = (dimension: number, share: number) => tenth(dimension * share, MIN_WALL_M, dimension - MIN_WALL_M);
  switch (kind) {
    case "l_shape":
      return { kind, walls_m: { b: part(length_m, 0.4), c: part(width_m, 0.4) } };
    case "t_shape": {
      // The narrow part is in the middle.
      const e = part(width_m, 0.4);
      return { kind, walls_m: { b: part(length_m, 0.4), c: tenth((width_m - e) / 2, MIN_WALL_M, width_m - e - MIN_WALL_M), e } };
    }
    case "u_shape": {
      const a = part(width_m, 0.3);
      return { kind, walls_m: { a, b: part(length_m, 0.4), c: tenth(width_m * 0.4, MIN_WALL_M, width_m - a - MIN_WALL_M) } };
    }
    case "angled_corner": {
      // The same off each wall, so that the slanted wall is at 45 degrees.
      const shorter = Math.min(width_m, length_m);
      const cut = tenth(shorter * 0.35, MIN_WALL_M, shorter - MIN_WALL_M);
      return { kind, walls_m: { a: clean(width_m - cut), c: clean(length_m - cut) } };
    }
  }
}

/**
 * The size of a room in a few words, for the user: "4 × 5 m, 2.5 m high" for a rectangle, and the
 * shape, the overall size and the floor for any other: "L-shape, 4 × 5 m overall, 16.8 m² of floor,
 * 2.5 m high".
 */
export function describeRoomSize(room: Room): string {
  const size = `${formatMetres(room.width_m)} × ${formatMetres(room.length_m)} m`;
  const high = `${formatMetres(room.height_m)} m high`;
  if (!room.shape) return `${size}, ${high}`;
  return `${SHAPE_NAMES[room.shape.kind]}, ${size} overall, ${formatMetres(floorArea(room))} m² of floor, ${high}`;
}
