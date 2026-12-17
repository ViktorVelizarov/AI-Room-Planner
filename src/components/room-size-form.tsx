"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  MAX_OPENINGS,
  newOpening,
  openingNames,
  openingProblems,
  parseOpeningOffset,
  parseOpeningWidth,
  wallInShape,
  wallSide,
  type Opening,
  type OpeningKind,
} from "../shared/openings";
import { DEFAULT_ROOM_SIZE, formatMetres, parseDimension, type RoomDimension } from "../shared/room";
import {
  ROOM_SHAPES,
  SHAPE_NAMES,
  SHAPE_WALLS,
  WALL_HINTS,
  defaultShape,
  parseWall,
  roomWalls,
  shapeProblems,
  type Room,
  type RoomShape,
  type RoomShapeKind,
  type ShapedKind,
  type WallLetter,
} from "../shared/room-shape";
import { SelectField, TextField } from "./form-fields";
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
  /** Called with the room, only when every field is valid: a rectangle has no `shape`, and a room without doors and windows no `openings`. */
  onConfirm: (room: Room) => void;
};

/** What was typed in the fields of the walls, for each shape that the user has chosen, so that going back to a shape finds its walls as they were. */
type WallTexts = Partial<Record<ShapedKind, Partial<Record<WallLetter, string>>>>;

/** The key of a field, for what has been touched and for the focus: a size, or a wall of a shape. */
const wallKey = (kind: ShapedKind, wall: WallLetter) => `${kind}.${wall}`;

/**
 * A door or a window as its fields show it (US-31): its kind, and what was typed or chosen, with an `id`
 * that stays the same when others are added or taken away, for what has been touched and for the focus.
 */
type OpeningEntry = { id: number; kind: OpeningKind; wall: string; offset: string; width: string };

const entryOf = (id: number, { kind, wall, offset_m, width_m }: Opening): OpeningEntry => ({
  id,
  kind,
  wall,
  offset: formatMetres(offset_m),
  width: formatMetres(width_m),
});

type OpeningField = "wall" | "offset" | "width";
const OPENING_FIELDS: readonly OpeningField[] = ["wall", "offset", "width"];
/** The key of a field of a door or a window. */
const openingKey = (id: number, field: OpeningField) => `opening.${id}.${field}`;
/** Where in a door or a window each of its fields is in the room description, for the problems that the room finds. */
const FIELD_OF_PROBLEM = { wall: "wall", offset_m: "offset", width_m: "width" } as const;

/** A wall in the list of walls to choose from: "Wall A (back, 4 m)". */
const wallOption = (room: Room) => (wall: ReturnType<typeof roomWalls>[number]) => ({
  value: wall.letter,
  label: `Wall ${wall.letter.toUpperCase()} (${wallSide(room, wall)}, ${formatMetres(wall.length_m)} m)`,
});

const SMALL_BUTTON =
  "rounded-full border border-black/15 px-4 py-1.5 text-sm font-medium hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-white/20 dark:hover:bg-white/10";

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
 * Then the doors and windows of the room, if the user adds any (US-31): the wall each one is in, how far
 * it starts from the left end of that wall, and how wide it is, which the outline draws too.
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
  // The last room that could be drawn, which the outline shows while a field holds something unusable. It has no doors or windows: they are added to it to draw it.
  const [drawn, setDrawn] = useState<Room>({ width_m: initial.width_m, length_m: initial.length_m, height_m: initial.height_m, ...(initial.shape ? { shape: initial.shape } : {}) });
  const [openings, setOpenings] = useState<OpeningEntry[]>(() => (initial.openings ?? []).map((opening, index) => entryOf(index, opening)));
  const nextOpeningId = useRef(initial.openings?.length ?? 0);
  // What a screen reader is told when a door or a window is added or taken away, and where the focus goes then.
  const [announcement, setAnnouncement] = useState("");
  const focusNext = useRef<string | null>(null);
  // A field's message appears once the user has left it, or tried to continue. It is only ever changed from what it is
  // at the time: Continue moves the focus to the first wrong field, and the field that is left then is marked as touched
  // in the same event, which must not undo what Continue marked.
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const touch = (keys: string[]) => setTouched((previous) => ({ ...previous, ...Object.fromEntries(keys.map((key) => [key, true])) }));
  const inputs = useRef<Record<string, HTMLInputElement | HTMLSelectElement | HTMLButtonElement | null>>({});

  // The focus goes to a door or a window that was just added, or to the button that adds one after one was taken away.
  useEffect(() => {
    if (focusNext.current) inputs.current[focusNext.current]?.focus();
    focusNext.current = null;
  }, [openings]);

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

  // The doors and windows (US-31): the walls to choose from are those of the room that is drawn, which is the room as typed whenever that can be.
  const names = openingNames(openings);
  const drawnWalls = roomWalls(drawn);
  const openingChecks = openings.map((entry, index) => ({
    wall: drawnWalls.some((wall) => wall.letter === entry.wall) ? undefined : `Choose the wall that ${names[index].toLowerCase()} is in.`,
    offset: parseOpeningOffset(names[index], entry.offset),
    width: parseOpeningWidth(entry.kind, names[index], entry.width),
  }));
  // The doors and windows whose fields all hold something usable, with their places in the list.
  const typedOpenings = openings.flatMap((entry, index) => {
    const { wall, offset, width } = openingChecks[index];
    if (wall || !offset.ok || !width.ok) return [];
    return [{ index, opening: { kind: entry.kind, wall: entry.wall as WallLetter, offset_m: offset.value, width_m: width.value } as Opening }];
  });
  /** What is wrong with the usable doors and windows in a room, by their places in the list and their fields. */
  const fitIn = (room: Room) =>
    openingProblems({ ...room, openings: typedOpenings.map(({ opening }) => opening) }, typedOpenings.map(({ index }) => names[index])).map((problem) => ({
      ...problem,
      index: typedOpenings[problem.index].index,
    }));
  // Whether a door or a window fits its wall is told once the size and the shape are right, as a wall that does not fit is.
  // The room that is drawn is then the room as typed.
  const roomIsRight = checks.width.ok && checks.length.ok && (kind === "rectangle" || (shape !== null && fitting.length === 0));
  const drawnFitting = fitIn(drawn);
  const openingFitting = roomIsRight ? drawnFitting : [];
  // The outline draws the doors and windows that fit the room it draws.
  const drawable = typedOpenings.filter(({ index }) => !drawnFitting.some((problem) => problem.index === index));

  /** The message of a field, whether or not it is shown yet. */
  const problemOf = (key: string): string | undefined => {
    if (key === "width" || key === "length" || key === "height") {
      const check = checks[key];
      return check.ok ? undefined : check.message;
    }
    if (key.startsWith("opening.")) {
      const [, entryId, field] = key.split(".");
      const index = openings.findIndex((entry) => entry.id === Number(entryId));
      if (index < 0) return undefined;
      const check = openingChecks[index];
      const fit = openingFitting.find((problem) => problem.index === index && FIELD_OF_PROBLEM[problem.field] === field)?.message;
      if (field === "wall") return check.wall ?? fit;
      const number = field === "offset" ? check.offset : check.width;
      return number.ok ? fit : number.message;
    }
    const wall = key.split(".")[1] as WallLetter;
    const check = wallChecks[wall];
    if (!check) return undefined;
    return check.ok ? fitting.find((problem) => problem.wall === wall)?.message : check.message;
  };
  const shownProblem = (key: string) => (touched[key] ? problemOf(key) : undefined);
  // The fields in the order of the page, which is the order the focus goes to the first one that is wrong.
  const order = [
    "width",
    "length",
    ...(kind === "rectangle" ? [] : walls.map((wall) => wallKey(kind, wall))),
    "height",
    ...openings.flatMap((entry) => OPENING_FIELDS.map((field) => openingKey(entry.id, field))),
  ];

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
    const nextDrawn = toDraw(next, text, texts, drawn);
    setKind(next);
    setDrawn(nextDrawn);
    // Another shape has other walls: a door or a window stays on its side of the room (`wallInShape`), and one that no longer fits says so at once.
    if (openings.length > 0) {
      setOpenings(
        openings.map((entry, index) => {
          const { offset, width } = openingChecks[index];
          const span = offset.ok && width.ok ? { offset_m: offset.value, width_m: width.value } : undefined;
          return { ...entry, wall: wallInShape(entry.wall, drawn, nextDrawn, span) };
        }),
      );
      touch(openings.flatMap((entry) => OPENING_FIELDS.map((field) => openingKey(entry.id, field))));
    }
  }

  function handleOpeningChange(entryId: number, change: Partial<Pick<OpeningEntry, "wall" | "offset" | "width">>) {
    setOpenings(openings.map((entry) => (entry.id === entryId ? { ...entry, ...change } : entry)));
  }

  /** Adds a door or a window in a free place of the room that is drawn, and puts the focus on its wall. */
  function handleAdd(added: OpeningKind) {
    const opening = newOpening({ ...drawn, openings: typedOpenings.map((typed) => typed.opening) }, added);
    const entry = entryOf(nextOpeningId.current++, opening);
    const next = [...openings, entry];
    setOpenings(next);
    setAnnouncement(`${openingNames(next).at(-1)} added, in wall ${opening.wall.toUpperCase()}.`);
    focusNext.current = openingKey(entry.id, "wall");
  }

  /** Takes a door or a window away, and puts the focus on the button that adds one of its kind. */
  function handleRemove(entryId: number) {
    const index = openings.findIndex((entry) => entry.id === entryId);
    setOpenings(openings.filter((entry) => entry.id !== entryId));
    setAnnouncement(`${names[index]} removed.`);
    focusNext.current = `add-${openings[index].kind}`;
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    touch(order);

    const firstInvalid = order.find((key) => problemOf(key));
    if (firstInvalid || !checks.width.ok || !checks.length.ok || !checks.height.ok) {
      if (firstInvalid) inputs.current[firstInvalid]?.focus();
      return;
    }
    const size = { width_m: checks.width.value, length_m: checks.length.value, height_m: checks.height.value };
    // A rectangle has no `shape`, and a room without doors and windows no `openings`, as before they could have them.
    const room: Room = shape ? { ...size, shape } : size;
    onConfirm(typedOpenings.length > 0 ? { ...room, openings: typedOpenings.map(({ opening }) => opening) } : room);
  }

  const field = (key: RoomDimension, label: string) => (
    <TextField
      key={key}
      id={`${id}-${key}`}
      label={label}
      numeric
      value={text[key]}
      onChange={(value) => handleChange(key, value)}
      onBlur={() => touch([key])}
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
                    onBlur={() => touch([key])}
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

          <fieldset aria-describedby={`${id}-openings-hint`} className="flex flex-col gap-4 rounded-lg border border-black/10 p-4 dark:border-white/15">
            <legend className="px-1 text-sm font-medium">Doors and windows</legend>
            <p id={`${id}-openings-hint`} className="-mt-1 text-xs text-zinc-600 dark:text-zinc-400">
              Add them so that the AI keeps the floor in front of each door clear and does not block the windows. For each one, choose its wall
              and enter how far it starts from the left end of that wall as you face the wall from inside the room.
            </p>
            {openings.map((entry, index) => {
              const name = names[index];
              const key = (field: OpeningField) => openingKey(entry.id, field);
              const fieldId = (field: OpeningField) => `${id}-opening-${entry.id}-${field}`;
              const left = (field: OpeningField) => () => touch([key(field)]);
              return (
                <fieldset key={entry.id} className="flex flex-col gap-3 rounded-lg border border-black/10 p-3 pt-2 dark:border-white/15">
                  <legend className="px-1 text-sm font-semibold">{name}</legend>
                  <SelectField
                    id={fieldId("wall")}
                    label="Wall"
                    value={entry.wall}
                    placeholder="Choose a wall"
                    options={drawnWalls.map(wallOption(drawn))}
                    onChange={(value) => handleOpeningChange(entry.id, { wall: value })}
                    onBlur={left("wall")}
                    error={shownProblem(key("wall"))}
                    selectRef={(element) => {
                      inputs.current[key("wall")] = element;
                    }}
                  />
                  {/* Side by side when the card is wide enough for both labels on one line, else one under the other. */}
                  <div className="@container">
                    <div className="grid gap-3 @xs:grid-cols-2">
                      <TextField
                        id={fieldId("offset")}
                        label="From the left end (m)"
                        numeric
                        value={entry.offset}
                        onChange={(value) => handleOpeningChange(entry.id, { offset: value })}
                        onBlur={left("offset")}
                        error={shownProblem(key("offset"))}
                        inputRef={(element) => {
                          inputs.current[key("offset")] = element;
                        }}
                      />
                      <TextField
                        id={fieldId("width")}
                        label="Width (m)"
                        numeric
                        value={entry.width}
                        onChange={(value) => handleOpeningChange(entry.id, { width: value })}
                        onBlur={left("width")}
                        error={shownProblem(key("width"))}
                        inputRef={(element) => {
                          inputs.current[key("width")] = element;
                        }}
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => handleRemove(entry.id)}
                    aria-label={`Remove ${name.toLowerCase()}`}
                    className="min-h-6 self-end rounded-full px-2 text-xs font-medium text-zinc-700 underline underline-offset-2 hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-zinc-300"
                  >
                    Remove
                  </button>
                </fieldset>
              );
            })}
            {openings.length < MAX_OPENINGS ? (
              <div className="flex flex-wrap gap-2">
                {(["door", "window"] as const).map((added) => (
                  <button
                    key={added}
                    ref={(element) => {
                      inputs.current[`add-${added}`] = element;
                    }}
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => handleAdd(added)}
                    className={SMALL_BUTTON}
                  >
                    Add a {added}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-zinc-600 dark:text-zinc-400">A room can have at most {MAX_OPENINGS} doors and windows.</p>
            )}
            <p role="status" className="sr-only">
              {announcement}
            </p>
          </fieldset>
        </div>

        {/* The outline stays in sight beside the fields while the user goes down to the doors and windows. */}
        <div className="sm:sticky sm:top-4 sm:self-start">
          <RoomOutline {...drawn} openings={drawable.map(({ opening }) => opening)} names={drawable.map(({ index }) => names[index])} />
        </div>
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
