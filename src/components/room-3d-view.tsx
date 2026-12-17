"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { FURNITURE_NAMES } from "../shared/furniture";
import type { Pose } from "../shared/layout";
import { countOpenings } from "../shared/openings";
import { formatMetres } from "../shared/room";
import { describeRoomSize, floorArea, SHAPE_NAMES } from "../shared/room-shape";
import type { RoomDescription } from "../shared/room-description";
import { arrangeInRows, createRoomViewer, type CameraMove, type RoomViewer, type UnmatchedPiece } from "../viewer";

/** What a key does to the view: arrow keys turn the room, + and - zoom, Shift with an arrow key moves the view. */
function moveForKey(event: KeyboardEvent): CameraMove | null {
  // Keys with Ctrl, Alt or the system key mean something to the browser, such as Ctrl and + to zoom the page.
  if (event.ctrlKey || event.altKey || event.metaKey) return null;
  switch (event.key) {
    case "ArrowLeft":
      return event.shiftKey ? "move-left" : "turn-left";
    case "ArrowRight":
      return event.shiftKey ? "move-right" : "turn-right";
    case "ArrowUp":
      return event.shiftKey ? "move-up" : "turn-up";
    case "ArrowDown":
      return event.shiftKey ? "move-down" : "turn-down";
    case "+":
    case "=":
      return "zoom-in";
    case "-":
    case "_":
      return "zoom-out";
    default:
      return null;
  }
}

const BUTTON =
  "shrink-0 rounded-full border border-black/15 px-4 py-1.5 text-sm font-medium hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-white/20 dark:hover:bg-white/10";

const pieces = (count: number) => (count === 1 ? "1 piece" : `${count} pieces`);

/** What to tell the user about pieces that are plain boxes for want of a 3D model. */
function describeUnmatched(unmatched: UnmatchedPiece[]): string {
  const one = unmatched.length === 1;
  const names = unmatched.map(({ type, index }) => `${FURNITURE_NAMES[type]} (item ${index + 1})`).join(", ");
  return `${pieces(unmatched.length)} ${one ? "is" : "are"} shown as ${one ? "a plain grey box" : "plain grey boxes"} of ${one ? "its" : "their"} size, because no 3D model could be loaded for ${one ? "it" : "them"}: ${names}.`;
}

/**
 * The room in 3D, in the size of the description, with its furniture in it, which the user can look
 * around with the mouse, the touch screen or the keyboard, and put back to its starting view. The
 * furniture is where `layout` puts it, each piece at its place and facing its way, if there is a
 * layout for this list of furniture (one pose for each piece, in the order of the list); otherwise
 * it is lined up along the back wall. A piece with no 3D model is a plain box, and the user is told
 * which. If the browser cannot show 3D, it says so instead.
 *
 * What it is given as `children` goes right under the picture, above the size of the room and the
 * Reset button: the buttons that choose the layout (US-23) are there, so that they are by the picture
 * that they change, and the picture does not move when what they say about a layout is longer or shorter.
 * Nothing is shown of it when there is no 3D view, since there would be nothing for it to change.
 */
export function Room3DView({
  description,
  layout,
  layoutName,
  children,
}: {
  description: RoomDescription;
  layout?: readonly Pose[] | null;
  /** The name of the layout, such as "Cosy", which the label of the view says. */
  layoutName?: string;
  children?: ReactNode;
}) {
  const viewer = useRef<RoomViewer | null>(null);
  const [failed, setFailed] = useState(false);
  // What was shown for one list of furniture. A result for another list is out of date, and then the furniture is loading.
  const [shown, setShown] = useState<{ furniture: RoomDescription["furniture"]; unmatched: UnmatchedPiece[] } | null>(null);
  const hintId = useId();
  const { room, furniture } = description;
  const { width_m, length_m, height_m, shape, openings } = room;
  // A layout is for the list it was made for, and the page drops it when the types or sizes in that list change.
  // One with another number of poses than pieces would leave a piece without a place, so it is not used.
  const poses = layout && layout.length === furniture.length ? layout : null;

  // The viewer lives as long as the element it draws in: React calls this when the element is put
  // on the page and runs what it returns when the element goes, or when the room size changes.
  const mount = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      try {
        const created = createRoomViewer(element, { width_m, length_m, height_m, shape, openings });
        viewer.current = created;
        return () => {
          created.dispose();
          viewer.current = null;
        };
      } catch {
        // Most often the browser has no WebGL, or has used up the graphics contexts it allows.
        setFailed(true);
      }
    },
    // The shape and the doors and windows are part of the description, which is made once, so they are the same objects as long as the room is.
    [width_m, length_m, height_m, shape, openings],
  );

  // The furniture goes into the viewer that the line above made, which is why this runs after it,
  // and again whenever that viewer is made again for another room size, and when a layout comes or
  // another one replaces it. The furniture of the old arrangement stays in the room until the new one is ready.
  useEffect(() => {
    const current = viewer.current;
    if (!current) return;
    let cancelled = false;
    const places = poses ?? arrangeInRows({ width_m, length_m, height_m, shape, openings }, furniture);
    current.showFurniture(furniture.map((item, index) => ({ item, placement: places[index] }))).then((report) => {
      // A report of null means that other furniture was asked for since, or the viewer has gone.
      if (!cancelled && report) setShown({ furniture, unmatched: report.unmatched });
    });
    return () => {
      cancelled = true;
    };
  }, [width_m, length_m, height_m, shape, openings, furniture, poses]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const move = moveForKey(event);
    if (!move) return;
    // The arrow keys would otherwise scroll the page.
    event.preventDefault();
    viewer.current?.move(move);
  }

  if (failed) {
    return (
      <div
        role="alert"
        className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-900 dark:bg-red-950 dark:text-red-100"
      >
        The 3D view could not start. It needs WebGL, which this browser or device does not offer
        right now. The room description below is still right: it describes the same room.
      </div>
    );
  }

  const width = formatMetres(width_m);
  const length = formatMetres(length_m);
  const height = formatMetres(height_m);
  // A room that is not a rectangle (US-30) is said with its shape, its overall size and its floor.
  const size = shape
    ? `${SHAPE_NAMES[shape.kind]}, ${width} m wide and ${length} m long overall, ${formatMetres(floorArea(room))} square metres of floor, ${height} m high`
    : `${width} m wide, ${length} m long, ${height} m high`;
  // Its doors and windows, if it has any (US-31): "1 door and 2 windows".
  const doorsAndWindows = countOpenings(room);
  // What was shown for this list of furniture, or nothing while it is still loading.
  const result = shown?.furniture === furniture ? shown : null;

  return (
    <div className="flex flex-col gap-3">
      {/* select-none: turning the room and letting go outside the view must not select the page's text. */}
      <div
        ref={mount}
        role="group"
        aria-label={`3D view of the room: ${size}${doorsAndWindows ? `, ${doorsAndWindows}` : ""}, with ${pieces(furniture.length)} of furniture${poses ? ` in the ${layoutName ?? "suggested"} layout` : ""}`}
        aria-describedby={hintId}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        className="h-80 w-full overflow-hidden rounded-lg border border-black/10 bg-black/4 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-112 dark:border-white/15 dark:bg-white/6"
      />

      {/* A live region, so that a screen reader says when some of the furniture is not a model. It stays on
          the page when it is empty, with no height, because a region that is hidden is not announced; the
          negative margin takes back the gap that it would add. */}
      <div role="status" className="flex flex-col gap-2 empty:-mt-3">
        {!result && <p className="text-sm text-zinc-600 dark:text-zinc-400">Loading the furniture…</p>}
        {result && result.unmatched.length > 0 && (
          <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
            {describeUnmatched(result.unmatched)}
          </p>
        )}
      </div>

      {children}

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {describeRoomSize(room)}. The lines on the floor are 1 m apart.{doorsAndWindows && " Doors are brown and windows light blue."}
        </p>
        <button type="button" onClick={() => viewer.current?.resetView()} className={BUTTON}>
          Reset view
        </button>
      </div>

      <p id={hintId} className="text-sm text-zinc-600 dark:text-zinc-400">
        Drag to turn the room, scroll or pinch to zoom, and drag with the right button or with two
        fingers to move the view. With a keyboard, Tab to the view: the arrow keys turn it, + and −
        zoom, and Shift with an arrow key moves it.
      </p>
    </div>
  );
}
