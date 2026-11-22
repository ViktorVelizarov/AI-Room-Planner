"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { DEFAULT_ROOM_SIZE, formatMetres, parseDimension, type RoomDimension } from "../shared/room";
import {
  ROOM_SHAPES,
  SHAPE_NAMES,
  SHAPE_WALLS,
  WALL_HINTS,
  defaultShape,
  parseWall,
  shapeProblems,
  type Room,
  type RoomShape,
  type RoomShapeKind,
  type ShapedKind,
  type WallLetter,
} from "../shared/room-shape";
import { TextField } from "./form-fields";
import { RoomOutline, ShapeIcon } from "./room-outline";

const FIELDS = [
  { key: "width", label: "Width (m)", size: "width_m" },
  { key: "length", label: "Length (m)", size: "length_m" },
  { key: "height", label: "Height (m)", size: "height_m" },
] as const;

type Props = {
  /** What the fields start with. */
  initial?: Room;
  onBack: () => void;
  /** Called with the room, only when every field is valid: a rectangle has no `shape`. */
  onConfirm: (room: Room) => void;
};

/** What was typed in the fields of the walls, for each shape that the user has chosen, so that going back to a shape finds its walls as they were. */
type WallTexts = Partial<Record<ShapedKind, Partial<Record<WallLetter, string>>>>;

/** The key of a field, for what has been touched and for the focus: a size, or a wall of a shape. */
const wallKey = (kind: ShapedKind, wall: WallLetter) => `${kind}.${wall}`;

/** The walls of a shape as the fields show them. */
function wallTextsOf(shape: RoomShape): Partial<Record<WallLetter, string>> {
  return Object.fromEntries(Object.entries(shape.walls_m).map(([wall, metres]) => [wall, formatMetres(metres)]));
}

/** The shape that the walls typed for it make, if every one of them is a length a wall may have. */
function typedShape(kind: ShapedKind, texts: WallTexts): RoomShape | null {
  const walls = SHAPE_WALLS[kind].map((wall) => [wall, parseWall(wall, texts[kind]?.[wall] ?? "")] as const);
  if (!walls.every(([, check]) => check.ok)) return null;
  return { kind, walls_m: Object.fromEntries(walls.map(([wall, check]) => [wall, check.ok ? check.value : 0])) } as RoomShape;
}

/**
 * The room to draw, after a change: each size that is valid now, or the one drawn before, and the shape as
 * typed if its walls fit that size; else the shape drawn before, if it is the same shape and fits; else the
 * room drawn before, at the new height. So the outline always shows a room that can be.
 */
function toDraw(kind: RoomShapeKind, text: Record<RoomDimension, string>, walls: WallTexts, before: Room): Room {
  const valid = (dimension: RoomDimension, previous: number) => {
    const check = parseDimension(dimension, text[dimension]);
    return check.ok ? check.value : previous;
  };
  const size = { width_m: valid("width", before.width_m), length_m: valid("length", before.length_m), height_m: valid("height", before.height_m) };
  if (kind === "rectangle") return size;
  for (const shape of [typedShape(kind, walls), before.shape?.kind === kind ? before.shape : null]) {
    if (shape && shapeProblems({ ...size, shape }).length === 0) return { ...size, shape };
  }
  return { ...before, height_m: size.height_m };
}

/**
 * The size of the room, and its shape (US-30): the user chooses a shape from a list of the usual ones,
 * enters the overall width and length, and for any shape but a rectangle the length of a few of its walls,
 * and the height. A top-down outline follows what is typed, with every wall lettered and its length.
 */
export function RoomSizeForm({ initial = DEFAULT_ROOM_SIZE, onBack, onConfirm }: Props) {
  const id = useId();
  const [kind, setKind] = useState<RoomShapeKind>(initial.shape?.kind ?? "rectangle");
  const [text, setText] = useState<Record<RoomDimension, string>>({
    width: formatMetres(initial.width_m),
    length: formatMetres(initial.length_m),
    height: formatMetres(initial.height_m),
  });
  const [wallTexts, setWallTexts] = useState<WallTexts>(initial.shape ? { [initial.shape.kind]: wallTextsOf(initial.shape) } : {});
  // The last room that could be drawn, which the outline shows while a field holds something unusable.
  const [drawn, setDrawn] = useState<Room>(initial);
  // A field's message appears once the user has left it, or tried to continue.
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});

  const checks = {
    width: parseDimension("width", text.width),
    length: parseDimension("length", text.length),
    height: parseDimension("height", text.height),
  };
  const walls = kind === "rectangle" ? [] : SHAPE_WALLS[kind];
  const wallChecks = Object.fromEntries(walls.map((wall) => [wall, parseWall(wall, kind === "rectangle" ? "" : (wallTexts[kind]?.[wall] ?? ""))]));
  const shape = kind === "rectangle" ? null : typedShape(kind, wallTexts);
  // A wall that does not fit the width or the length is told once both of those are valid, at the wall.
  const fitting =
    shape && checks.width.ok && checks.length.ok ? shapeProblems({ width_m: checks.width.value, length_m: checks.length.value, shape }) : [];

  /** The message of a field, whether or not it is shown yet. */
  const problemOf = (key: string): string | undefined => {
    if (key === "width" || key === "length" || key === "height") {
      const check = checks[key];
      return check.ok ? undefined : check.message;
    }
    const wall = key.split(".")[1] as WallLetter;
    const check = wallChecks[wall];
    if (!check) return undefined;
    return check.ok ? fitting.find((problem) => problem.wall === wall)?.message : check.message;
  };
  const shownProblem = (key: string) => (touched[key] ? problemOf(key) : undefined);
  // The fields in the order of the page, which is the order the focus goes to the first one that is wrong.
  const order = ["width", "length", ...(kind === "rectangle" ? [] : walls.map((wall) => wallKey(kind, wall))), "height"];

  function handleChange(key: RoomDimension, value: string) {
    const next = { ...text, [key]: value };
    setText(next);
    setDrawn(toDraw(kind, next, wallTexts, drawn));
  }

  function handleWallChange(shapeKind: ShapedKind, wall: WallLetter, value: string) {
    const next = { ...wallTexts, [shapeKind]: { ...wallTexts[shapeKind], [wall]: value } };
    setWallTexts(next);
    setDrawn(toDraw(shapeKind, text, next, drawn));
  }

  function handleShapeChange(next: RoomShapeKind) {
    let texts = wallTexts;
    // A shape that is chosen for the first time starts with walls that fit the room as it is now.
    if (next !== "rectangle" && !wallTexts[next]) {
      const width = checks.width.ok ? checks.width.value : drawn.width_m;
      const length = checks.length.ok ? checks.length.value : drawn.length_m;
      texts = { ...wallTexts, [next]: wallTextsOf(defaultShape(next, width, length)) };
      setWallTexts(texts);
    }
    setKind(next);
    setDrawn(toDraw(next, text, texts, drawn));
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setTouched({ ...touched, ...Object.fromEntries(order.map((key) => [key, true])) });

    const firstInvalid = order.find((key) => problemOf(key));
    if (firstInvalid || !checks.width.ok || !checks.length.ok || !checks.height.ok) {
      if (firstInvalid) inputs.current[firstInvalid]?.focus();
      return;
    }
    const size = { width_m: checks.width.value, length_m: checks.length.value, height_m: checks.height.value };
    onConfirm(shape ? { ...size, shape } : size);
  }

  const field = (key: RoomDimension, label: string) => (
    <TextField
      key={key}
      id={`${id}-${key}`}
      label={label}
      numeric
      value={text[key]}
      onChange={(value) => handleChange(key, value)}
      onBlur={() => setTouched({ ...touched, [key]: true })}
      error={shownProblem(key)}
      inputRef={(element) => {
        inputs.current[key] = element;
      }}
    />
  );

  return (
    <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-6">
      <fieldset>
        <legend className="text-sm font-medium">Shape of the room</legend>
        <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
          {ROOM_SHAPES.map((option) => (
            <label
              key={option}
              className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-black/15 px-1 py-2 text-center text-xs hover:bg-black/5 has-[:checked]:border-foreground has-[:checked]:bg-black/5 has-[:checked]:font-semibold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-blue-600 dark:border-white/20 dark:hover:bg-white/10 dark:has-[:checked]:border-foreground dark:has-[:checked]:bg-white/10"
            >
              <input
                type="radio"
                name={`${id}-shape`}
                value={option}
                checked={kind === option}
                onChange={() => handleShapeChange(option)}
                className="sr-only"
              />
              <ShapeIcon kind={option} />
              {SHAPE_NAMES[option]}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-6 sm:grid-cols-2 sm:items-center">
        <div className="flex flex-col gap-4">
          {FIELDS.filter(({ key }) => key !== "height").map(({ key, label }) => field(key, label))}

          {kind !== "rectangle" && (
            <fieldset className="flex flex-col gap-4 rounded-lg border border-black/10 p-4 dark:border-white/15">
              <legend className="px-1 text-sm font-medium">Walls of the {SHAPE_NAMES[kind]}</legend>
              <p className="-mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                The letters are those of the outline. The other walls follow from these, the width and the length.
              </p>
              {walls.map((wall) => {
                const key = wallKey(kind, wall);
                return (
                  <TextField
                    key={key}
                    id={`${id}-${kind}-${wall}`}
                    label={`Wall ${wall.toUpperCase()} (m)`}
                    hint={WALL_HINTS[kind][wall]}
                    numeric
                    value={wallTexts[kind]?.[wall] ?? ""}
                    onChange={(value) => handleWallChange(kind, wall, value)}
                    onBlur={() => setTouched({ ...touched, [key]: true })}
                    error={shownProblem(key)}
                    inputRef={(element) => {
                      inputs.current[key] = element;
                    }}
                  />
                );
              })}
            </fieldset>
          )}

          {field("height", "Height (m)")}
        </div>

        <RoomOutline {...drawn} />
      </div>

      {/* The buttons keep the focus where it is when they are pressed with a mouse or a finger. Otherwise the
          field the user leaves shows its message at once, which pushes the buttons down by its height between
          the press and the release, and the click is lost; Continue shows every message itself. */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onBack}
          className="rounded-full border border-black/15 px-5 py-2.5 text-sm font-medium hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-white/20 dark:hover:bg-white/10"
        >
          Back
        </button>
        <button
          type="submit"
          onMouseDown={(event) => event.preventDefault()}
          className="rounded-full bg-foreground px-5 py-2.5 text-sm font-medium text-background transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          Continue
        </button>
      </div>
    </form>
  );
}
