import { z } from "zod";
import { footprintCorners, intoPolygon, type Footprint, type Overlap, type Point } from "./footprint";
import { readDecimal, type NumberCheck } from "./numbers";
import { formatMetres } from "./room";
import { MAX_WALL_M, WALL_LETTERS, inwards, roomWalls, type Floor, type Room, type Wall, type WallLetter } from "./room-shape";

/**
 * The doors and windows of a room (US-31). Each one is in a wall: the user says which wall, how far
 * along it the door or window starts, and how wide it is. The distance is measured from the left end
 * of the wall as someone standing in the room and facing the wall sees it. That end is the corner the
 * wall starts from when the walls are lettered round the room (`roomWalls`), so one rule holds for
 * every wall of every shape.
 *
 * A door needs the floor in front of it: it swings open there and people walk in through it. That
 * area is kept clear of furniture (a rug may lie in it), and the checks and the fixing of a layout hold
 * the AI to it as they do to the walls. The AI is asked not to block a window with tall furniture, but
 * that is a matter of taste, so the code does not check it. The heights of doors and windows are the
 * usual ones, since they matter for the drawing and the advice only.
 *
 * A room without doors and windows has no `openings` at all, so everything about it is as it was
 * before rooms had them.
 */

export const OPENING_KINDS = ["door", "window"] as const;
export type OpeningKind = (typeof OPENING_KINDS)[number];

/** What each kind is called, at the start of a sentence. */
export const OPENING_NAMES: Record<OpeningKind, string> = { door: "Door", window: "Window" };

/** How wide a door or a window may be, in metres. */
export const OPENING_WIDTHS: Record<OpeningKind, { min: number; max: number }> = {
  door: { min: 0.5, max: 5 },
  window: { min: 0.2, max: MAX_WALL_M },
};

/** How wide a new door or window is when it is added: an ordinary one. */
export const DEFAULT_OPENING_WIDTH_M: Record<OpeningKind, number> = { door: 0.9, window: 1.2 };

/** The most doors and windows that a room may have, together. */
export const MAX_OPENINGS = 12;

/** The heights a door and a window are drawn at, in metres from the floor: a door from the floor up, a window from its sill to its top. */
export const DOOR_HEIGHT_M = 2;
export const WINDOW_SILL_M = 0.9;
export const WINDOW_TOP_M = 2.1;
/** In a room that is lower than that, a door or a window stops this far below the ceiling. */
const BELOW_CEILING_M = 0.1;

/** How deep the floor in front of a door is kept clear: as deep as the door is wide, but at most this, in metres. */
export const DOOR_CLEAR_DEPTH_M = 1;

/** How far a new door or window is kept from the corners and from the doors and windows already in the wall, in metres. */
const NEW_OPENING_MARGIN_M = 0.1;

const offsetSchema = z.number().min(0).max(MAX_WALL_M);
const wallSchema = z.enum(WALL_LETTERS);
const widthSchema = (kind: OpeningKind) => z.number().min(OPENING_WIDTHS[kind].min).max(OPENING_WIDTHS[kind].max);

/**
 * A door or a window: its kind, the letter of the wall it is in, how far it starts from the left end of
 * that wall (`offset_m`) and how wide it is, in metres. Whether it fits in its wall is checked with the
 * room (`openingProblems`), since the walls depend on the room.
 */
export const openingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("door"), wall: wallSchema, offset_m: offsetSchema, width_m: widthSchema("door") }),
  z.object({ kind: z.literal("window"), wall: wallSchema, offset_m: offsetSchema, width_m: widthSchema("window") }),
]);

export type Opening = z.infer<typeof openingSchema>;

/** A length or a place without the noise of adding up decimals: 3.0000000000000004 is 3. */
const clean = (metres: number) => Math.round(metres * 1e6) / 1e6;

/** A list for a sentence: "A, B and C". */
export const listed = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** The name of each door and window for the user, numbered by kind in the order of the list: "Door 1", "Window 1", "Window 2". */
export function openingNames(openings: readonly Pick<Opening, "kind">[]): string[] {
  const counts: Record<OpeningKind, number> = { door: 0, window: 0 };
  return openings.map(({ kind }) => `${OPENING_NAMES[kind]} ${++counts[kind]}`);
}

/** Where a wall is in the room: along one side of its overall rectangle, inside it (a wall of the part that is not floor), or slanted. */
export type WallSide = "back" | "right" | "front" | "left" | "inner" | "slanted";

/** Which side of the room a wall is on. */
export function wallSide(room: Floor, { from, to }: Pick<Wall, "from" | "to">): WallSide {
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  if (near(from.z, to.z)) return near(from.z, -room.length_m / 2) ? "back" : near(from.z, room.length_m / 2) ? "front" : "inner";
  if (near(from.x, to.x)) return near(from.x, -room.width_m / 2) ? "left" : near(from.x, room.width_m / 2) ? "right" : "inner";
  return "slanted";
}

/** The direction along a wall, from its left end (seen from inside) to its right end. */
function along({ from, to, length_m }: Wall): Point {
  return { x: (to.x - from.x) / length_m, z: (to.z - from.z) / length_m };
}

/** Where a door or a window is: its wall, and the points of the wall where it starts and ends. */
export type PlacedOpening = { wall: Wall; from: Point; to: Point };

/**
 * Where a door or a window is in the room: the wall it is in, and the points of that wall where it starts
 * (`offset_m` from the left end) and ends. `null` if the room has no wall of that letter. It is not cut to
 * the wall: one that goes past the end of its wall is a problem (`openingProblems`).
 */
export function placeOpening(room: Floor, opening: Pick<Opening, "wall" | "offset_m" | "width_m">): PlacedOpening | null {
  const wall = roomWalls(room).find((each) => each.letter === opening.wall);
  if (!wall) return null;
  const direction = along(wall);
  const at = (distance: number): Point => ({ x: clean(wall.from.x + direction.x * distance), z: clean(wall.from.z + direction.z * distance) });
  return { wall, from: at(opening.offset_m), to: at(opening.offset_m + opening.width_m) };
}

/** How high the bottom and the top of a door or a window are, in metres from the floor, in a room of this height. */
export function openingHeights(kind: OpeningKind, height_m: number): { bottom: number; top: number } {
  const top = Math.min(kind === "door" ? DOOR_HEIGHT_M : WINDOW_TOP_M, clean(height_m - BELOW_CEILING_M));
  return { bottom: kind === "door" ? 0 : WINDOW_SILL_M, top };
}

/** How deep the floor in front of a door of this width is kept clear, in metres. */
export const doorClearDepth = (width_m: number) => Math.min(width_m, DOOR_CLEAR_DEPTH_M);

/**
 * The floor in front of a door that is kept clear: as wide as the door, and as deep as the door is wide,
 * up to 1 m. `corners` go round it: the two ends of the door, then the far side. The other fields say
 * where it is in the directions of its wall, for pushing a piece out of it.
 */
export type DoorArea = {
  /** The door's place among the doors of the room, from 0: door 1 is 0. */
  door: number;
  corners: [Point, Point, Point, Point];
  /** The left end of the wall, the direction along the wall from there, and the direction into the room. */
  origin: Point;
  along: Point;
  inward: Point;
  /** Where the door starts and ends along the wall, and how deep the area is, in metres. */
  start: number;
  end: number;
  depth: number;
};

const NONE: DoorArea[] = [];
const doorAreaCache = new WeakMap<Floor, { width: number; length: number; shape: Floor["shape"]; openings: Floor["openings"]; areas: DoorArea[] }>();

/**
 * The areas in front of the doors of a room that are kept clear, one for each door in a wall the room has.
 * They are kept for each room, since the checks of a layout ask for them many thousands of times.
 */
export function doorAreas(room: Floor): DoorArea[] {
  const { openings } = room;
  if (!openings || !openings.some((opening) => opening.kind === "door")) return NONE;
  const kept = doorAreaCache.get(room);
  if (kept && kept.width === room.width_m && kept.length === room.length_m && kept.shape === room.shape && kept.openings === openings) return kept.areas;

  const areas: DoorArea[] = [];
  openings
    .filter((opening) => opening.kind === "door")
    .forEach((opening, door) => {
      const placed = placeOpening(room, opening);
      if (!placed) return;
      const origin = placed.wall.from;
      const direction = along(placed.wall);
      const inward = inwards(placed.wall);
      const [start, end] = [opening.offset_m, opening.offset_m + opening.width_m];
      const depth = doorClearDepth(opening.width_m);
      // Not rounded, so that the sides of the area run exactly along the wall and across it.
      const corner = (distance: number, deep: number): Point => ({
        x: origin.x + direction.x * distance + inward.x * deep,
        z: origin.z + direction.z * distance + inward.z * deep,
      });
      areas.push({ door, corners: [corner(start, 0), corner(end, 0), corner(end, depth), corner(start, depth)], origin, along: direction, inward, start, end, depth });
    });
  doorAreaCache.set(room, { width: room.width_m, length: room.length_m, shape: room.shape, openings, areas });
  return areas;
}

/** Whether a footprint is in the area in front of a door, more than only touching it. */
export const inDoorArea = (footprint: Footprint, area: DoorArea) => intoPolygon(footprint, area.corners) !== null;

/** The smallest and the largest of the points along a direction. */
function extent(points: readonly Point[], axis: Point) {
  const values = points.map(({ x, z }) => x * axis.x + z * axis.z);
  return { min: Math.min(...values), max: Math.max(...values) };
}

/**
 * How far a footprint that is in an area has to move in a direction to be out of it. Two convex shapes are
 * apart when some side of either can be put between them, so it is the shortest move that takes the
 * footprint past the area along the normal of one of their sides.
 */
function distanceOut(corners: readonly Point[], area: DoorArea, direction: Point): number {
  const normals = [area.along, area.inward, ...[1, 3].map((k) => {
    const [a, b] = [corners[0], corners[k]];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    return { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
  })];
  let shortest = Infinity;
  for (const normal of normals) {
    const speed = normal.x * direction.x + normal.z * direction.z;
    if (Math.abs(speed) < 1e-12) continue;
    const [mine, its] = [extent(corners, normal), extent(area.corners, normal)];
    shortest = Math.min(shortest, speed > 0 ? (its.max - mine.min) / speed : (mine.max - its.min) / -speed);
  }
  return shortest;
}

/**
 * How a footprint that is in the area in front of a door gets out of it: by the shortest of the three
 * ways that do not go through the wall, which are into the room and along the wall either way. `x` and
 * `z` are the direction to move it, and `depth` how far. `null` if it is not in the area.
 */
export function outOfDoorArea(footprint: Footprint, area: DoorArea): Overlap | null {
  if (!inDoorArea(footprint, area)) return null;
  const corners = footprintCorners(footprint);
  const ways = [area.inward, area.along, { x: -area.along.x, z: -area.along.z }].map((way) => ({ ...way, depth: distanceOut(corners, area, way) }));
  return ways.reduce((best, way) => (way.depth < best.depth ? way : best));
}

/** A door or a window that does not fit the room, and why, as a sentence for the user, told at the field it is about. */
export type OpeningProblem = { index: number; field: "wall" | "offset_m" | "width_m"; message: string };

/**
 * What is wrong with the doors and windows of a room: one in a wall that the room does not have, one that
 * is wider than its wall or goes past the end of it, or one that overlaps a door or window before it in the
 * same wall. Each has one problem at most, the first of these. `names` are what to call them, which is
 * their names in the list (`openingNames`) unless the caller numbers them otherwise. Their own sizes are
 * taken as they are; their limits are checked with them.
 */
export function openingProblems(room: Floor, names: readonly string[] = openingNames(room.openings ?? [])): OpeningProblem[] {
  const walls = roomWalls(room);
  const problems: OpeningProblem[] = [];
  const kept: { index: number; wall: WallLetter; start: number; end: number }[] = [];
  (room.openings ?? []).forEach((opening, index) => {
    const name = names[index];
    const letter = opening.wall.toUpperCase();
    const wall = walls.find((each) => each.letter === opening.wall);
    if (!wall) {
      problems.push({ index, field: "wall", message: `${name} is in wall ${letter}, which this room does not have: its walls are A to ${walls.at(-1)!.letter.toUpperCase()}.` });
      return;
    }
    const length = formatMetres(wall.length_m);
    if (opening.width_m > wall.length_m + 1e-9) {
      problems.push({ index, field: "width_m", message: `${name} is wider than wall ${letter}, which is ${length} m long.` });
      return;
    }
    const [start, end] = [opening.offset_m, opening.offset_m + opening.width_m];
    if (end > wall.length_m + 1e-9) {
      const most = formatMetres(wall.length_m - opening.width_m);
      problems.push({ index, field: "offset_m", message: `${name} goes past the end of wall ${letter}, which is ${length} m long: it can start at most ${most} m from the left end.` });
      return;
    }
    const other = kept.find((each) => each.wall === opening.wall && start < each.end - 1e-9 && each.start < end - 1e-9);
    if (other) {
      problems.push({ index, field: "offset_m", message: `${name} overlaps ${names[other.index].toLowerCase()} in wall ${letter}.` });
      return;
    }
    kept.push({ index, wall: opening.wall, start, end });
  });
  return problems;
}

/**
 * A new door or window for a room, in a place that is free: a door in the front wall and a window in the
 * back wall if there is room in it, else in the longest wall that has room, in the middle of the biggest
 * free stretch of that wall. If no wall has room, it starts at the left end of the first wall it would
 * have gone in, and the check of the room says what is wrong.
 */
export function newOpening(room: Floor, kind: OpeningKind): Opening {
  const width_m = DEFAULT_OPENING_WIDTH_M[kind];
  const wanted: WallSide = kind === "door" ? "front" : "back";
  const walls = roomWalls(room).sort(
    (a, b) => Number(wallSide(room, b) === wanted) - Number(wallSide(room, a) === wanted) || b.length_m - a.length_m,
  );
  for (const wall of walls) {
    const taken = (room.openings ?? [])
      .filter((opening) => opening.wall === wall.letter)
      .map((opening) => [opening.offset_m, opening.offset_m + opening.width_m])
      .sort(([a], [b]) => a - b);
    // The free stretches of the wall, between the corners and the doors and windows already in it.
    const free: [number, number][] = [];
    let from = 0;
    for (const [start, end] of taken) {
      free.push([from, start]);
      from = Math.max(from, end);
    }
    free.push([from, wall.length_m]);
    // Of stretches that are as long as each other, the first; 4 - 2.6 is a hair longer than 1.4 - 0.
    const [start, end] = free.reduce((best, stretch) => (stretch[1] - stretch[0] > best[1] - best[0] + 1e-9 ? stretch : best));
    if (end - start - 2 * NEW_OPENING_MARGIN_M >= width_m - 1e-9) {
      return { kind, wall: wall.letter, offset_m: Math.round(((start + end - width_m) / 2) * 100) / 100, width_m };
    }
  }
  return { kind, wall: walls[0].letter, offset_m: 0, width_m };
}

/**
 * The wall that a door or a window goes in when the room takes another shape. Walls are lettered round the room, so a
 * letter is another wall in another shape: wall C is the front wall of a rectangle and a wall inside an L. One in a wall
 * along a side of the room (the back, the right, the front or the left) goes in the wall of the new shape on that side,
 * at the same distance from its left end, which is what was measured in the room; of two walls on that side (the back
 * of a U), in the first that it fits in, with `span`, else in the first. One in a wall inside the room or a slanted
 * wall, or in a wall that the room it was in does not have, keeps its letter.
 */
export function wallInShape(wall: string, before: Floor, after: Floor, span?: Pick<Opening, "offset_m" | "width_m">): string {
  const old = roomWalls(before).find((each) => each.letter === wall);
  if (!old) return wall;
  const side = wallSide(before, old);
  if (side === "inner" || side === "slanted") return wall;
  const onSide = roomWalls(after).filter((each) => wallSide(after, each) === side);
  const fits = span ? onSide.find((each) => span.offset_m + span.width_m <= each.length_m + 1e-9) : undefined;
  return (fits ?? onSide[0] ?? old).letter;
}

/** The doors and windows of a room counted, in a few words: "1 door and 2 windows", "1 window", or "" for none. */
export function countOpenings({ openings = [] }: Pick<Room, "openings">): string {
  const count = (kind: OpeningKind) => openings.filter((opening) => opening.kind === kind).length;
  const words = (kind: OpeningKind) => (count(kind) === 1 ? `1 ${kind}` : `${count(kind)} ${kind}s`);
  return listed(OPENING_KINDS.filter((kind) => count(kind) > 0).map(words));
}

/** The doors and windows of a room and the walls they are in, in a few words: "1 door in wall C and 2 windows in walls A and B", or "" for none. */
export function describeOpenings({ openings = [] }: Pick<Room, "openings">): string {
  return listed(
    OPENING_KINDS.flatMap((kind) => {
      const these = openings.filter((opening) => opening.kind === kind);
      if (these.length === 0) return [];
      const walls = [...new Set(these.map((opening) => opening.wall.toUpperCase()))].sort();
      return [`${these.length === 1 ? `1 ${kind}` : `${these.length} ${kind}s`} in ${walls.length === 1 ? "wall" : "walls"} ${listed(walls)}`];
    }),
  );
}

/**
 * Reads what the user typed for how far a door or a window is from the left end of its wall, as the size
 * fields read a size: a decimal point or a decimal comma, and a message for the field when it is not a
 * distance it may be. `name` is what the door or window is called, such as "Door 1".
 */
export function parseOpeningOffset(name: string, text: string): NumberCheck {
  const typed = text.trim();
  if (typed === "") return { ok: false, message: `Enter how far ${name.toLowerCase()} is from the left end of the wall, in metres.` };
  const value = readDecimal(typed);
  if (value === null) return { ok: false, message: "The distance must be a number, for example 0.5." };
  if (value > MAX_WALL_M) return { ok: false, message: `The distance must be between 0 and ${MAX_WALL_M} m.` };
  return { ok: true, value };
}

/** Reads what the user typed for the width of a door or a window, with a message when it is not a width that kind may have. */
export function parseOpeningWidth(kind: OpeningKind, name: string, text: string): NumberCheck {
  const typed = text.trim();
  if (typed === "") return { ok: false, message: `Enter the width of ${name.toLowerCase()} in metres.` };
  const value = readDecimal(typed);
  if (value === null) return { ok: false, message: `The width must be a number, for example ${DEFAULT_OPENING_WIDTH_M[kind]}.` };
  const { min, max } = OPENING_WIDTHS[kind];
  if (value < min || value > max) return { ok: false, message: `A ${kind} must be between ${min} and ${max} m wide.` };
  return { ok: true, value };
}
