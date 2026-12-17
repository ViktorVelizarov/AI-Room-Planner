import { describe, expect, it } from "vitest";
import type { FurnitureItem } from "../shared/furniture";
import { intoPolygon, outsideRoom, overlap } from "../shared/footprint";
import type { RoomSize } from "../shared/room";
import { notFloor, type Room } from "../shared/room-shape";
import { PIECE_GAP_M, WALL_GAP_M, arrangeInRows, type Placement } from "./arrangement";

const piece = (width_cm: number, depth_cm: number): FurnitureItem => ({
  label: "sofa",
  width_cm,
  depth_cm,
  height_cm: 80,
  color: "grey",
  material: "fabric",
});

// 4 m wide, so the pieces can stand from x = -1.9 to x = 1.9; 5 m long, so the back is at z = -2.5.
const room: RoomSize = { width_m: 4, length_m: 5, height_m: 2.5 };

const near = (actual: Placement, expected: Placement) => {
  expect(actual.x_m).toBeCloseTo(expected.x_m, 9);
  expect(actual.z_m).toBeCloseTo(expected.z_m, 9);
};

describe("arrangeInRows", () => {
  it("puts the first piece in the back left corner, a gap from each wall", () => {
    // A sofa 2 m wide and 0.9 m deep: its left edge at -1.9, its back edge at -2.4.
    const [sofa] = arrangeInRows(room, [piece(200, 90)]);

    near(sofa, { x_m: -0.9, z_m: -1.95 });
  });

  it("puts the next piece beside it, a gap away, with the back edges in line", () => {
    const [sofa, table] = arrangeInRows(room, [piece(200, 90), piece(100, 60)]);

    // The table starts 0.15 m after the sofa ends (at x = 0.1), so its middle is at 0.1 + 0.15 + 0.5.
    near(table, { x_m: 0.75, z_m: -2.1 });
    expect(sofa.z_m - 0.9 / 2).toBeCloseTo(table.z_m - 0.6 / 2, 9);
    expect(table.z_m - 0.6 / 2).toBeCloseTo(-2.5 + WALL_GAP_M, 9);
  });

  it("starts a new row, in front of the one before, when a piece does not fit what is left of the row", () => {
    const places = arrangeInRows(room, [piece(200, 90), piece(100, 60), piece(160, 90)]);

    // The first row is 0.9 m deep, so the next one starts at -2.4 + 0.9 + 0.15 = -1.35, at the left again.
    near(places[2], { x_m: -1.1, z_m: -0.9 });
  });

  it("goes on in the new row from the left, beside the piece that started it", () => {
    const places = arrangeInRows(room, [piece(200, 90), piece(100, 60), piece(160, 90), piece(40, 40)]);

    // The third piece ends at x = -0.3, so the fourth starts at -0.15 and is 0.4 m wide.
    near(places[3], { x_m: 0.05, z_m: -1.35 + 0.2 });
  });

  it("makes a row as deep as its deepest piece", () => {
    const places = arrangeInRows(room, [piece(100, 50), piece(100, 120), piece(100, 70), piece(250, 60)]);

    // The first three share a row of 1.2 m (their widths and gaps are 3.3 m); the fourth, 2.5 m wide, has to start a new one.
    near(places[3], { x_m: -1.9 + 1.25, z_m: -2.4 + 1.2 + 0.15 + 0.3 });
  });

  it("gives a piece that is wider than the room a row of its own, in the middle", () => {
    const places = arrangeInRows(room, [piece(100, 50), piece(500, 80), piece(100, 50)]);

    // The first row is 0.5 m deep, so the wide piece's row starts at -2.4 + 0.5 + 0.15 = -1.75 and is 0.8 m deep.
    near(places[1], { x_m: 0, z_m: -1.75 + 0.4 });
    // Nothing shares its row: the next piece is in a new row at the left, 0.8 m + a gap further.
    near(places[2], { x_m: -1.9 + 0.5, z_m: -1.75 + 0.8 + 0.15 + 0.25 });
  });

  it("puts a first piece that is wider than the room in the middle of the back row, and the next one in a new row", () => {
    const places = arrangeInRows(room, [piece(500, 80), piece(100, 50)]);

    near(places[0], { x_m: 0, z_m: -2.4 + 0.4 });
    near(places[1], { x_m: -1.9 + 0.5, z_m: -2.4 + 0.8 + 0.15 + 0.25 });
  });

  it("keeps the order of the list, and gives one place to each piece", () => {
    const items = [piece(100, 50), piece(120, 60), piece(80, 40), piece(90, 90), piece(70, 70)];

    const places = arrangeInRows(room, items);

    expect(places).toHaveLength(items.length);
    // Within a row the pieces go from left to right in the order of the list.
    expect(places[1].x_m).toBeGreaterThan(places[0].x_m);
    expect(places[2].x_m).toBeGreaterThan(places[1].x_m);
  });

  it("has nothing to place for an empty list", () => {
    expect(arrangeInRows(room, [])).toEqual([]);
  });

  it("does not change the pieces it is given, and gives the same answer every time", () => {
    const items = Object.freeze([Object.freeze(piece(200, 90)), Object.freeze(piece(100, 60))]);

    expect(arrangeInRows(room, items)).toEqual(arrangeInRows(room, items));
  });

  it("goes on in rows past the front wall if the furniture does not fit the room, instead of squeezing it in", () => {
    const items = Array.from({ length: 8 }, () => piece(180, 150));

    const places = arrangeInRows(room, items);

    const frontEdge = Math.max(...places.map((place) => place.z_m + 0.75));
    expect(frontEdge).toBeGreaterThan(room.length_m / 2);
  });

  it("lines the pieces up in the same way in a room of any size", () => {
    const small = arrangeInRows({ width_m: 1, length_m: 1, height_m: 2 }, [piece(50, 40)]);
    const large = arrangeInRows({ width_m: 20, length_m: 20, height_m: 5 }, [piece(50, 40)]);

    near(small[0], { x_m: -0.5 + 0.1 + 0.25, z_m: -0.5 + 0.1 + 0.2 });
    near(large[0], { x_m: -10 + 0.1 + 0.25, z_m: -10 + 0.1 + 0.2 });
  });
});

describe("arrangeInRows: whatever the furniture and the room", () => {
  // A small random generator that gives the same numbers every run, so a failure can be repeated.
  const random = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  it("never lets two pieces overlap or come closer than the gap, and keeps them inside the walls on the left, right and back", () => {
    const next = random(12345);
    const between = (min: number, max: number) => min + next() * (max - min);

    for (let round = 0; round < 300; round++) {
      const size: RoomSize = { width_m: between(2, 12), length_m: between(2, 12), height_m: 2.5 };
      const items = Array.from({ length: 1 + Math.floor(next() * 10) }, () =>
        // Every piece fits the width of the room, so that it can share it with the walls' gap.
        piece(between(20, Math.min(250, (size.width_m - 2 * WALL_GAP_M) * 100)), between(20, 150)),
      );

      const places = arrangeInRows(size, items);

      const boxes = items.map((item, i) => ({
        left: places[i].x_m - item.width_cm / 200,
        right: places[i].x_m + item.width_cm / 200,
        back: places[i].z_m - item.depth_cm / 200,
        front: places[i].z_m + item.depth_cm / 200,
      }));
      const where = `round ${round}: ${JSON.stringify(size)}`;
      boxes.forEach((box, i) => {
        expect(box.left, `${where}, piece ${i} left`).toBeGreaterThanOrEqual(-size.width_m / 2 + WALL_GAP_M - 1e-9);
        expect(box.right, `${where}, piece ${i} right`).toBeLessThanOrEqual(size.width_m / 2 - WALL_GAP_M + 1e-9);
        expect(box.back, `${where}, piece ${i} back`).toBeGreaterThanOrEqual(-size.length_m / 2 + WALL_GAP_M - 1e-9);
      });
      for (let a = 0; a < boxes.length; a++) {
        for (let b = a + 1; b < boxes.length; b++) {
          const apartAcross = Math.max(boxes[a].left - boxes[b].right, boxes[b].left - boxes[a].right);
          const apartAlong = Math.max(boxes[a].back - boxes[b].front, boxes[b].back - boxes[a].front);
          expect(Math.max(apartAcross, apartAlong), `${where}, pieces ${a} and ${b}`).toBeGreaterThanOrEqual(PIECE_GAP_M - 1e-9);
        }
      }
    }
  });
});

describe("arrangeInRows in a room that is not a rectangle (US-30)", () => {
  // 4 m wide and 5 m long, without its back right corner of 1.5 x 2 m: x from 0.5 to 2 and z from -2.5 to -0.5.
  const lRoom: Room = { ...room, shape: { kind: "l_shape", walls_m: { b: 2, c: 1.5 } } };
  const SHAPED: Room[] = [
    lRoom,
    { width_m: 6, length_m: 5, height_m: 2.5, shape: { kind: "t_shape", walls_m: { b: 2, c: 2, e: 1.5 } } },
    { width_m: 6, length_m: 5, height_m: 2.5, shape: { kind: "u_shape", walls_m: { a: 2, b: 2, c: 1.5 } } },
    { width_m: 4, length_m: 5, height_m: 2.5, shape: { kind: "angled_corner", walls_m: { a: 2.6, c: 3.6 } } },
  ];
  const pieces = [piece(200, 90), piece(80, 80), piece(100, 60), piece(150, 40), piece(40, 40), piece(50, 50), piece(80, 30), piece(160, 230)];

  /** Whether a piece of the rows is clear of what is not floor, by the gap of the rows. */
  const clear = (room: Room, item: FurnitureItem, place: Placement) =>
    notFloor(room).every((part) => !intoPolygon({ x_m: place.x_m, z_m: place.z_m, width_m: item.width_cm / 100, depth_m: item.depth_cm / 100, rotation_deg: 0 }, part, WALL_GAP_M - 1e-9));

  it("goes on along the back wall of the arm, and starts the next row past the missing corner", () => {
    // 2 m + 0.8 m with a gap does not fit in the 2.3 m of the arm, so the armchair starts a row in front of the sofa.
    const [sofa, armchair] = arrangeInRows(lRoom, [piece(200, 90), piece(80, 80)]);

    near(sofa, { x_m: -0.9, z_m: -1.95 });
    expect(armchair.x_m).toBeCloseTo(-1.5, 9);
    expect(armchair.z_m).toBeCloseTo(-2.4 + 0.9 + PIECE_GAP_M + 0.4, 9);
  });

  it("puts every piece clear of what is not floor, in any shape", () => {
    for (const shaped of SHAPED) {
      const places = arrangeInRows(shaped, pieces);
      places.forEach((place, index) => expect(clear(shaped, pieces[index], place), `${shaped.shape!.kind} ${index}`).toBe(true));
    }
  });

  it("puts a piece in a row past what is not floor, when it does not fit before it", () => {
    // In the U, the left part is 2 m wide: a piece of 2.5 m cannot stand in it, nor across the gap, so it stands in front of the gap.
    const u = SHAPED[2];
    const [wide] = arrangeInRows(u, [piece(250, 50)]);

    expect(clear(u, piece(250, 50), wide)).toBe(true);
    expect(wide.z_m - 0.25).toBeGreaterThanOrEqual(-0.5 + WALL_GAP_M - 1e-9);
  });

  it("goes on past the gap of a U, in the same row, to the part on the other side, when the piece does not fit before it", () => {
    // The left part is 2 m wide, 1.8 m with the gaps, so a piece of 2 m goes to the right part, which starts at 0.5 + 0.1.
    const u: Room = { width_m: 6, length_m: 5, height_m: 2.5, shape: { kind: "u_shape", walls_m: { a: 2, b: 2, c: 1.5 } } };
    const [wide] = arrangeInRows(u, [piece(200, 50)]);

    expect(wide.x_m).toBeCloseTo(0.6 + 1, 6);
    expect(wide.z_m).toBeCloseTo(-2.4 + 0.25, 6);
  });

  it("moves a row that has no place for a piece forward a centimetre at a time, to just past what is not floor", () => {
    // The gap of this U is 1.75 m deep, so a piece that fits in neither part beside it starts 10 cm in front of it, at z = -0.65.
    const u: Room = { width_m: 6, length_m: 5, height_m: 2.5, shape: { kind: "u_shape", walls_m: { a: 2, b: 1.75, c: 1.5 } } };
    const [wide] = arrangeInRows(u, [piece(250, 50)]);

    expect(wide.x_m).toBeCloseTo(-2.9 + 1.25, 6);
    expect(wide.z_m).toBeCloseTo(-0.65 + 0.25, 6);
  });

  it("puts a piece that the rows would put past the front wall on the floor instead, when there is room for it", () => {
    // The living room of the 3D check: in a T of 5 x 4 m and a U of 5 x 4 m the rows ran past the front wall with floor to spare.
    const living = [piece(200, 90), piece(80, 85), piece(100, 60), piece(140, 45), { ...piece(160, 230), label: "rug" as const }, piece(35, 35), piece(90, 32)];
    for (const shaped of [
      { width_m: 5, length_m: 4, height_m: 2.5, shape: { kind: "t_shape", walls_m: { b: 1.6, c: 1.5, e: 2 } } },
      { width_m: 5, length_m: 4, height_m: 2.5, shape: { kind: "u_shape", walls_m: { a: 1.5, b: 1.6, c: 2 } } },
    ] as Room[]) {
      const places = arrangeInRows(shaped, living);
      places.forEach((place, index) => {
        const foot = { x_m: place.x_m, z_m: place.z_m, width_m: living[index].width_cm / 100, depth_m: living[index].depth_cm / 100, rotation_deg: 0 };
        // On the floor; not always 10 cm from the walls, which a rug of 2.3 m in the 2.4 m of the front of the U cannot be.
        expect(outsideRoom(foot, shaped), `${shaped.shape!.kind} ${index}`).toBe(0);
      });
    }
  });

  it("keeps the gaps of the rows for a piece that it puts on the floor: 10 cm to a wall and 15 cm to another piece", () => {
    // In the T of the 3D check the lamp and the bookshelf go to the narrow part.
    const living = [piece(200, 90), piece(80, 85), piece(100, 60), piece(140, 45), { ...piece(160, 230), label: "rug" as const }, piece(35, 35), piece(90, 32)];
    const t: Room = { width_m: 5, length_m: 4, height_m: 2.5, shape: { kind: "t_shape", walls_m: { b: 1.6, c: 1.5, e: 2 } } };
    const places = arrangeInRows(t, living);
    const foot = (index: number) => ({ x_m: places[index].x_m, z_m: places[index].z_m, width_m: living[index].width_cm / 100, depth_m: living[index].depth_cm / 100, rotation_deg: 0 });

    for (const index of [5, 6]) {
      expect(outsideRoom(foot(index), t, WALL_GAP_M - 1e-9), `${index}`).toBe(0);
      for (let other = 0; other < living.length; other++) {
        if (other === index || living[other].label === "rug") continue;
        expect(overlap(foot(index), foot(other), PIECE_GAP_M - 1e-9), `${index} and ${other}`).toBeNull();
      }
    }
  });

  it("leaves past the front wall what does not fit in the room at all, as in a rectangle", () => {
    // Six beds of 1.6 x 2 m in an L with 16.8 m2 of floor.
    const beds = Array.from({ length: 6 }, () => piece(160, 200));
    const places = arrangeInRows({ width_m: 5, length_m: 4, height_m: 2.5, shape: { kind: "l_shape", walls_m: { b: 1.6, c: 2 } } }, beds);

    expect(places.some((place) => place.z_m - 1 > 2)).toBe(true);
  });

  it("puts the pieces of a rectangle exactly where it did before rooms had shapes", () => {
    expect(arrangeInRows({ ...room, shape: undefined }, pieces)).toEqual(arrangeInRows(room, pieces));
  });
});

describe("arrangeInRows with doors (US-31)", () => {
  const door = (wall: "a" | "b" | "c" | "d" | "e" | "f", offset_m: number, width_m = 0.9) => ({ kind: "door" as const, wall, offset_m, width_m });
  const pieces = [piece(200, 90), piece(80, 80), piece(100, 60), piece(150, 40), piece(40, 40), piece(50, 50), piece(80, 30), piece(160, 230)];

  /**
   * Whether a piece of the rows is clear of the floor in front of each door of the room. The rows keep their gap from it, but
   * a piece that they would put past the front wall goes to the nearest free place, as in the fixing of a layout, which may
   * touch it: the floor kept clear is the room that a door needs already.
   */
  const clearOfDoors = (shaped: Room, item: FurnitureItem, place: Placement) =>
    (shaped.openings ?? [])
      .filter((opening) => opening.kind === "door")
      .every((opening) => {
        // Worked out here for the walls these rooms have doors in: A along the back, C along the front, F along the left.
        const { offset_m, width_m } = opening;
        const depth = Math.min(width_m, 1);
        const [halfWidth, halfLength] = [shaped.width_m / 2, shaped.length_m / 2];
        const area =
          opening.wall === "a"
            ? { minX: -halfWidth + offset_m, maxX: -halfWidth + offset_m + width_m, minZ: -halfLength, maxZ: -halfLength + depth }
            : opening.wall === "c"
              ? { minX: halfWidth - offset_m - width_m, maxX: halfWidth - offset_m, minZ: halfLength - depth, maxZ: halfLength }
              : { minX: -halfWidth, maxX: -halfWidth + depth, minZ: halfLength - offset_m - width_m, maxZ: halfLength - offset_m };
        const [w, d] = [item.width_cm / 200, item.depth_cm / 200];
        const gap = -1e-9;
        return place.x_m + w <= area.minX - gap || place.x_m - w >= area.maxX + gap || place.z_m + d <= area.minZ - gap || place.z_m - d >= area.maxZ + gap;
      });

  it("starts the back row past a door in the back wall, the gap of the rows from the floor kept clear in front of it", () => {
    // The door is from x = -1.5 to -0.6, so the sofa, 2 m wide, starts at -0.6 + 0.1 and its middle is at 0.5.
    const withDoor: Room = { ...room, openings: [door("a", 0.5)] };
    const [sofa] = arrangeInRows(withDoor, [piece(200, 90)]);

    expect(sofa.x_m).toBeCloseTo(0.5, 6);
    expect(sofa.z_m).toBeCloseTo(-1.95, 9);
  });

  it("puts every piece clear of the floor in front of each door, in the room and clear of each other, in a rectangle and in an L", () => {
    // The L has 17 m2 of floor, too little for the rows of all the pieces with a big rug among them (which the rows treat as
    // any other piece) and two doors: a piece that finds no free place stays where it was, so it has the others without the rug.
    const rooms: [Room, FurnitureItem[]][] = [
      [{ ...room, openings: [door("a", 0.5), door("c", 1.5)] }, pieces],
      [{ ...room, openings: [door("a", 2.9, 1), door("c", 0.1, 1.8)] }, pieces],
      [{ width_m: 4, length_m: 5, height_m: 2.5, shape: { kind: "l_shape", walls_m: { b: 2, c: 1.5 } }, openings: [door("a", 1), door("f", 1)] }, pieces.slice(0, 7)],
    ];
    for (const [each, pieces] of rooms) {
      const places = arrangeInRows(each, pieces);
      places.forEach((place, index) => {
        expect(clearOfDoors(each, pieces[index], place), `${JSON.stringify(each.openings)} ${index}`).toBe(true);
        const foot = { x_m: place.x_m, z_m: place.z_m, width_m: pieces[index].width_cm / 100, depth_m: pieces[index].depth_cm / 100, rotation_deg: 0 };
        expect(outsideRoom(foot, each), `${index}`).toBe(0);
      });
      for (let a = 0; a < places.length; a++) {
        for (let b = a + 1; b < places.length; b++) {
          const footOf = (k: number) => ({ x_m: places[k].x_m, z_m: places[k].z_m, width_m: pieces[k].width_cm / 100, depth_m: pieces[k].depth_cm / 100, rotation_deg: 0 });
          expect(overlap(footOf(a), footOf(b)), `${a} ${b}`).toBeNull();
        }
      }
    }
  });

  it("is the rows it was for a room with windows only, or with an empty list", () => {
    const before = arrangeInRows(room, pieces);
    expect(arrangeInRows({ ...room, openings: [] }, pieces)).toEqual(before);
    expect(arrangeInRows({ ...room, openings: [{ kind: "window", wall: "a", offset_m: 0, width_m: 4 }] }, pieces)).toEqual(before);
  });
});
