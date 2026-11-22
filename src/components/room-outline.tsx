import type { Point } from "../shared/footprint";
import { formatMetres } from "../shared/room";
import { defaultShape, floorArea, inwards, roomCorners, roomWalls, SHAPE_NAMES, type Room, type RoomShapeKind, type Wall } from "../shared/room-shape";

const VIEW = { width: 320, height: 240 };
// Room for the labels along the top and left edges.
const PADDING = { x: 44, y: 40 };

/** The rectangle that draws a room: as large as fits the drawing, centred, with the room's proportions. */
export function fitRoom(width_m: number, length_m: number) {
  const scale = Math.min(
    (VIEW.width - 2 * PADDING.x) / width_m,
    (VIEW.height - 2 * PADDING.y) / length_m,
  );
  const width = width_m * scale;
  const height = length_m * scale;
  return { x: (VIEW.width - width) / 2, y: (VIEW.height - height) / 2, width, height };
}

/** How far a wall's label is from the wall, in the units of the drawing. */
const LABEL_GAP = 7;
/** About how wide a letter of a label is, and how high a line, at its size of 11 units: a little more than they are, to be safe. */
const LETTER_WIDTH = 6.5;
const LINE_HEIGHT = 13;

/** A wall's label: where it is written, which way the text goes from there, and what it says. */
export type WallLabel = {
  letter: string;
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  baseline: "auto" | "middle" | "hanging";
  text: string;
};

/** The box that a label takes, about. */
export function labelBox({ x, y, anchor, baseline, text }: WallLabel) {
  const width = text.length * LETTER_WIDTH;
  const left = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
  const top = baseline === "hanging" ? y : baseline === "middle" ? y - LINE_HEIGHT / 2 : y - LINE_HEIGHT;
  return { left, top, right: left + width, bottom: top + LINE_HEIGHT };
}

type Box = ReturnType<typeof labelBox>;
type Segment = { a: { x: number; y: number }; b: { x: number; y: number } };

/** Whether a line of the drawing goes through a box: the part of the line inside the box, if any, by clipping it to each side. */
function crosses({ a, b }: Segment, box: Box): boolean {
  let [low, high] = [0, 1];
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  for (const [p, q] of [
    [-dx, a.x - box.left],
    [dx, box.right - a.x],
    [-dy, a.y - box.top],
    [dy, box.bottom - a.y],
  ]) {
    if (p === 0) {
      if (q <= 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) low = Math.max(low, t);
    else high = Math.min(high, t);
    if (low >= high) return false;
  }
  return true;
}

/**
 * Where to write the label of each wall: next to the middle of the wall, outside the room, reading
 * away from it. A label that would cover one written before it, or a line of the outline, is slid
 * along its own wall until it does not: two walls that face each other across a narrow gap need it
 * (the gap of a U), and so does a wall shorter than its label next to a wall that goes on from it
 * (under the wide part of a T).
 */
export function placeLabels(walls: readonly Wall[], toDrawing: (point: Point) => { x: number; y: number }): WallLabel[] {
  const placed: WallLabel[] = [];
  const lines: Segment[] = walls.map((wall) => ({ a: toDrawing(wall.from), b: toDrawing(wall.to) }));
  for (const wall of walls) {
    const middle = toDrawing({ x: (wall.from.x + wall.to.x) / 2, z: (wall.from.z + wall.to.z) / 2 });
    // Away from the room; z runs down the drawing, as y does.
    const into = inwards(wall);
    const [ax, ay] = [-into.x, -into.z];
    const label: WallLabel = {
      letter: wall.letter.toUpperCase(),
      x: middle.x + ax * LABEL_GAP,
      y: middle.y + ay * LABEL_GAP,
      anchor: ax > 0.3 ? "start" : ax < -0.3 ? "end" : "middle",
      baseline: ay < -0.3 ? "auto" : ay > 0.3 ? "hanging" : "middle",
      text: `${wall.letter.toUpperCase()} ${formatMetres(wall.length_m)} m`,
    };
    const length = Math.hypot(wall.to.x - wall.from.x, wall.to.z - wall.from.z);
    const along = { x: (wall.to.x - wall.from.x) / length, y: (wall.to.z - wall.from.z) / length };
    for (let step = 0; step < 30; step++) {
      const mine = labelBox(label);
      const otherLabel = placed.find((other) => {
        const theirs = labelBox(other);
        return mine.left < theirs.right && theirs.left < mine.right && mine.top < theirs.bottom && theirs.top < mine.bottom;
      });
      const line = otherLabel ? null : lines.find((each) => crosses(each, mine));
      // The point to move away from: the other label, or the middle of the line.
      const from = otherLabel ?? (line ? { x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 } : null);
      if (!from) break;
      const away = Math.sign((label.x - from.x) * along.x + (label.y - from.y) * along.y) || 1;
      label.x += along.x * away * 2;
      label.y += along.y * away * 2;
    }
    placed.push(label);
  }
  return placed;
}

/** A list for a sentence: "A, B and C". */
const listed = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/**
 * A room that is not a rectangle (US-30) seen from above: its outline, in its overall rectangle, with the
 * letter and the length of every wall next to it, outside the room, as the fields of the walls name them.
 */
function ShapedOutline({ room }: { room: Room }) {
  const { width_m, length_m, height_m, shape } = room;
  const box = fitRoom(width_m, length_m);
  const scale = box.width / width_m;
  const toDrawing = ({ x, z }: Point) => ({ x: box.x + (x + width_m / 2) * scale, y: box.y + (z + length_m / 2) * scale });
  const walls = roomWalls(room);
  const outline = walls.map(({ from }, index) => `${index === 0 ? "M" : "L"} ${toDrawing(from).x} ${toDrawing(from).y}`).join(" ") + " Z";
  const width = formatMetres(width_m);
  const length = formatMetres(length_m);
  const named = walls.map(({ letter, length_m: wall }) => `${letter.toUpperCase()} ${formatMetres(wall)} m`);

  return (
    <figure className="flex flex-col items-center gap-2">
      <svg
        viewBox={`0 0 ${VIEW.width} ${VIEW.height}`}
        role="img"
        aria-label={`Top-down outline of the room: ${SHAPE_NAMES[shape!.kind]}, ${width} metres wide and ${length} metres long overall. Going round from the back left corner, the walls are ${listed(named)}.`}
        className="w-full max-w-sm"
      >
        <path d={outline} strokeWidth={2} strokeLinejoin="round" className="fill-black/5 stroke-current dark:fill-white/10" />
        {placeLabels(walls, toDrawing).map((label, index) => (
          <text
            key={label.letter}
            x={label.x}
            y={label.y}
            textAnchor={label.anchor}
            dominantBaseline={label.baseline}
            className="fill-current text-[11px]"
          >
            <tspan className="font-semibold">{label.letter}</tspan> {formatMetres(walls[index].length_m)} m
          </text>
        ))}
      </svg>
      <figcaption className="text-xs text-zinc-500 dark:text-zinc-400">
        Seen from above, {width} × {length} m overall, {formatMetres(floorArea(room))} m² of floor. Ceiling height{" "}
        {formatMetres(height_m)} m.
      </figcaption>
    </figure>
  );
}

/** A simple view of the room from above, to check that its size, and its shape, look right. */
export function RoomOutline(room: Room) {
  if (room.shape) return <ShapedOutline room={room} />;
  const { width_m, length_m, height_m } = room;
  const drawn = fitRoom(width_m, length_m);
  const width = formatMetres(width_m);
  const length = formatMetres(length_m);

  return (
    <figure className="flex flex-col items-center gap-2">
      <svg
        viewBox={`0 0 ${VIEW.width} ${VIEW.height}`}
        role="img"
        aria-label={`Top-down outline of the room, ${width} metres wide and ${length} metres long`}
        className="w-full max-w-sm"
      >
        <rect
          x={drawn.x}
          y={drawn.y}
          width={drawn.width}
          height={drawn.height}
          rx={2}
          strokeWidth={2}
          className="fill-black/5 stroke-current dark:fill-white/10"
        />
        <text
          x={VIEW.width / 2}
          y={drawn.y - 10}
          textAnchor="middle"
          className="fill-current text-xs"
        >
          {width} m
        </text>
        <text
          transform={`translate(${drawn.x - 12} ${VIEW.height / 2}) rotate(-90)`}
          textAnchor="middle"
          className="fill-current text-xs"
        >
          {length} m
        </text>
      </svg>
      <figcaption className="text-xs text-zinc-500 dark:text-zinc-400">
        Seen from above. Ceiling height {formatMetres(height_m)} m.
      </figcaption>
    </figure>
  );
}

/** A small picture of a shape, for the button that chooses it: the shape in a room a little wider than it is long. */
export function ShapeIcon({ kind }: { kind: RoomShapeKind }) {
  const [width, length] = [4, 3];
  const room = { width_m: width, length_m: length, shape: kind === "rectangle" ? undefined : defaultShape(kind, width, length) };
  // 40 by 30 units, with a margin of 2 for the line.
  const points = roomCorners(room)
    .map(({ x, z }) => `${2 + (x + width / 2) * 9} ${2 + (z + length / 2) * 26 / 3}`)
    .join(" ");
  return (
    <svg viewBox="0 0 40 30" aria-hidden="true" className="h-8 w-10">
      <polygon points={points} strokeWidth={1.5} strokeLinejoin="round" className="fill-current/10 stroke-current" />
    </svg>
  );
}
