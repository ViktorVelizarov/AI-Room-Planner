import { intoPolygon } from "../shared/footprint";
import type { FurnitureItem } from "../shared/furniture";
import { placeNearest } from "../shared/layout-fix";
import { doorAreas } from "../shared/openings";
import { notFloor, type Room } from "../shared/room-shape";

/**
 * Where a piece stands and which way it faces. `x_m` and `z_m` are the middle of its footprint, in
 * metres from the middle of the floor (x across, z along the length). `rotation_deg` is the way its
 * front faces: 0 towards the front of the room (+z), and a positive angle turns the front towards +x,
 * as `rotation.y` does in Three.js. It is the rule of the footprint check (`src/shared/footprint.ts`)
 * and of a layout (`Pose` in `src/shared/layout.ts`), so a layout is a list of placements. A placement
 * with no rotation faces the front.
 */
export type Placement = { x_m: number; z_m: number; rotation_deg?: number };

/** How far a row starts from the walls, and how far pieces are from each other, in metres. */
export const WALL_GAP_M = 0.1;
export const PIECE_GAP_M = 0.15;

/** How far apart the places are that are tried for a piece in a room that is not a rectangle, in metres. */
const STEP_M = 0.01;

/**
 * The simple arrangement shown until a layout has been made: the pieces in the order of the list,
 * side by side in a row along the back wall, starting at the left, with a small gap to the walls
 * and between the pieces. A piece that does not fit in what is left of a row starts the next row,
 * in front of the one before. A piece wider than the room has a row to itself, in the middle. If
 * the furniture does not fit the room, the rows go on past the front wall. The pieces face the
 * front of the room. The result has one place for each piece, in the same order.
 *
 * In a room that is not a rectangle (US-30) the rows go round the part that is not floor, with the
 * same gap as to a wall: a piece goes to the first place in its row, from the left, where it is clear
 * of it, and a row that has no such place for a piece starts further forward. Rows waste the floor
 * beside a narrow part, so a piece that they would put past the front wall goes to the nearest free
 * place on the floor instead, with the same gaps, if there is one; only one that has none is past it.
 * The rows go round the floor in front of a door in the same way (US-31), in a rectangle too.
 */
export function arrangeInRows(room: Room, items: readonly FurnitureItem[]): Placement[] {
  const left = -room.width_m / 2 + WALL_GAP_M;
  const available = room.width_m - 2 * WALL_GAP_M;
  // What the rows go round: the part that is not floor, and the floor in front of each door.
  const outside = [...notFloor(room), ...doorAreas(room).map((area) => area.corners)];
  const clear = (x: number, z: number, width: number, depth: number) =>
    outside.every((part) => !intoPolygon({ x_m: x + width / 2, z_m: z + depth / 2, width_m: width, depth_m: depth, rotation_deg: 0 }, part, WALL_GAP_M));
  // The back edge of the row, and how deep the pieces in it are so far.
  let rowBack = -room.length_m / 2 + WALL_GAP_M;
  let rowDepth = 0;
  // Where the next piece of this row would start.
  let cursor = left;
  let rowHasPieces = false;

  const startNewRow = () => {
    rowBack += rowDepth + PIECE_GAP_M;
    rowDepth = 0;
    cursor = left;
    rowHasPieces = false;
  };

  /** The first place in the row, from the cursor on, where a piece is clear of what is not floor, or `null` if there is none before the end of the row. */
  const clearPlace = (width: number, depth: number): number | null => {
    for (let x = cursor; x + width <= left + available + 1e-9; x += STEP_M) {
      if (clear(x, rowBack, width, depth)) return x;
    }
    return null;
  };

  const rows = items.map((item) => {
    const width = item.width_cm / 100;
    const depth = item.depth_cm / 100;
    const tooWide = width > available;
    if (rowHasPieces && (tooWide || cursor + width > left + available)) startNewRow();
    if (!tooWide && outside.length > 0) {
      let place = clearPlace(width, depth);
      while (place === null) {
        // A row with pieces in it goes on in the next row; an empty one moves forward, where there is more floor.
        if (rowHasPieces) startNewRow();
        else rowBack += STEP_M;
        place = clearPlace(width, depth);
      }
      cursor = place;
    }

    // The back edges of the pieces in a row are in line, as furniture against a wall is.
    const placement = { x_m: tooWide ? 0 : cursor + width / 2, z_m: rowBack + depth / 2 };
    // A piece that is wider than the room moves the cursor past the end of the row, so the next piece wraps.
    cursor += width + PIECE_GAP_M;
    rowDepth = Math.max(rowDepth, depth);
    rowHasPieces = true;
    return placement;
  });
  if (outside.length === 0) return rows;

  // The search leaves every piece that is on the floor, clear of the others, where it is.
  const { poses } = placeNearest(items, rows.map((place) => ({ ...place, rotation_deg: 0 })), room, { gap: PIECE_GAP_M, wallGap: WALL_GAP_M });
  return poses.map(({ x_m, z_m }) => ({ x_m, z_m }));
}
