import { describe, expect, it } from "vitest";
import { defaultShape, isOnFloor, roomWalls, type Floor, type ShapedKind } from "../shared/room-shape";
import { fitRoom, labelBox, openingMark, placeLabels } from "./room-outline";

// The labels of the walls in the outline of a room that is not a rectangle (US-30).

const SHAPES: ShapedKind[] = ["l_shape", "t_shape", "u_shape", "angled_corner"];
const SIZES = [
  [4, 5],
  [5, 4],
  [6, 5],
  [3, 3],
  [2, 1.5],
  [10, 8],
  [20, 6],
  [1.5, 12],
];

/** The labels of a room as the outline places them, with the way from the drawing back to the room. */
function labelsOf(room: Floor) {
  const box = fitRoom(room.width_m, room.length_m);
  const scale = box.width / room.width_m;
  const toDrawing = ({ x, z }: { x: number; z: number }) => ({ x: box.x + (x + room.width_m / 2) * scale, y: box.y + (z + room.length_m / 2) * scale });
  const toRoom = ({ x, y }: { x: number; y: number }) => ({ x: (x - box.x) / scale - room.width_m / 2, z: (y - box.y) / scale - room.length_m / 2 });
  return { labels: placeLabels(roomWalls(room), toDrawing), toRoom };
}

describe("placeLabels", () => {
  it("writes each wall's letter and length", () => {
    const { labels } = labelsOf({ width_m: 4, length_m: 5, shape: { kind: "l_shape", walls_m: { b: 2, c: 1.5 } } });

    expect(labels.map((label) => label.text)).toEqual(["A 2.5 m", "B 2 m", "C 1.5 m", "D 3 m", "E 4 m", "F 5 m"]);
  });

  it("writes a label above a wall that faces down the drawing, below one that faces up, and beside one that faces sideways", () => {
    const { labels } = labelsOf({ width_m: 4, length_m: 5, shape: { kind: "l_shape", walls_m: { b: 2, c: 1.5 } } });
    const [a, b, , d, e, f] = labels;

    expect([a.baseline, a.anchor]).toEqual(["auto", "middle"]); // the back wall: above it
    expect([e.baseline, e.anchor]).toEqual(["hanging", "middle"]); // the front wall: below it
    expect([b.anchor, d.anchor, f.anchor]).toEqual(["start", "start", "end"]); // inner wall B and the right wall to the right, the left wall to the left
  });

  it.each(SHAPES)("keeps the labels of a %s from covering each other, at every size", (kind) => {
    for (const [width_m, length_m] of SIZES) {
      const { labels } = labelsOf({ width_m, length_m, shape: defaultShape(kind, width_m, length_m) });
      for (let i = 0; i < labels.length; i++) {
        for (let j = i + 1; j < labels.length; j++) {
          const [a, b] = [labelBox(labels[i]), labelBox(labels[j])];
          const apart = a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
          expect(apart, `${kind} ${width_m} x ${length_m}: ${labels[i].text} and ${labels[j].text}`).toBe(true);
        }
      }
    }
  });

  it.each(SHAPES)("keeps every label of a %s off the lines of the outline, at every size", (kind) => {
    // Not a U of 1.5 x 12 m: its gap of 0.6 m is 8 units wide in the drawing, and no label fits in it, however it is slid.
    for (const [width_m, length_m] of SIZES.filter(([width]) => kind !== "u_shape" || width >= 2)) {
      const room = { width_m, length_m, shape: defaultShape(kind, width_m, length_m) };
      const box = fitRoom(width_m, length_m);
      const scale = box.width / width_m;
      const toDrawing = ({ x, z }: { x: number; z: number }) => ({ x: box.x + (x + width_m / 2) * scale, y: box.y + (z + length_m / 2) * scale });
      const { labels } = labelsOf(room);
      for (const wall of roomWalls(room)) {
        const [a, b] = [toDrawing(wall.from), toDrawing(wall.to)];
        // Points every half unit along the line.
        const count = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2);
        for (let i = 0; i <= count; i++) {
          const p = { x: a.x + ((b.x - a.x) * i) / count, y: a.y + ((b.y - a.y) * i) / count };
          for (const label of labels) {
            const { left, right, top, bottom } = labelBox(label);
            const inside = p.x > left + 0.01 && p.x < right - 0.01 && p.y > top + 0.01 && p.y < bottom - 0.01;
            expect(inside, `${kind} ${width_m} x ${length_m}: ${label.text} on wall ${wall.letter}`).toBe(false);
          }
        }
      }
    }
  });

  it.each(SHAPES)("starts every label of a %s off the floor, outside the room", (kind) => {
    for (const [width_m, length_m] of SIZES) {
      const room = { width_m, length_m, shape: defaultShape(kind, width_m, length_m) };
      const { labels, toRoom } = labelsOf(room);
      for (const label of labels) expect(isOnFloor(toRoom(label), room), `${kind} ${width_m} x ${length_m}: ${label.text}`).toBe(false);
    }
  });

  it("slides the label of the second of two walls that face each other across the gap of a U along its wall, and leaves the first", () => {
    const room: Floor = { width_m: 4, length_m: 5, shape: defaultShape("u_shape", 4, 5) };
    const { labels } = labelsOf(room);
    const box = fitRoom(4, 5);

    const [b, d] = [labels[1], labels[3]];
    expect(b.y).toBeCloseTo(box.y + 1 * (box.width / 4), 6); // the middle of wall B, which runs 2 m from the back wall
    expect(d.y).toBeLessThan(b.y - 12); // up wall D, clear of B's label
  });
});

describe("openingMark: the mark of a door or a window in the outline (US-31)", () => {
  it("is the first letter of its kind and its number", () => {
    expect(["Door 1", "Window 1", "Window 12", "Door 3"].map(openingMark)).toEqual(["D1", "W1", "W12", "D3"]);
  });
});
