import {
  BoxGeometry,
  BufferGeometry,
  DirectionalLight,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Object3D,
  PlaneGeometry,
  Scene,
  Shape,
  ShapeGeometry,
  Vector2,
} from "three";
import type { Point } from "../shared/footprint";
import { openingHeights, openingNames, placeOpening } from "../shared/openings";
import type { RoomSize } from "../shared/room";
import { inwards, isOnFloor, roomCorners, roomWalls, wallFacing, type Room } from "../shared/room-shape";

/**
 * The 3D room, and the axes everything in the viewer uses. One unit is one metre. The origin is
 * the middle of the floor, and y points up from the floor: x runs along the width and z along the
 * length, so the room fills x from -width/2 to width/2, y from 0 to the height and z from
 * -length/2 to length/2. Seen from above with x to the right, z runs down the screen, as in the
 * outline of the "Your room" step. The "front" of the room is the side where z is largest, which
 * is the side the camera starts on. A piece of furniture stands on the floor, so its place is
 * given by x and z, measured from the middle of the room.
 *
 * Every wall faces into the room and is drawn on that side only. From outside, the walls nearest
 * the camera face away from it and are not drawn, so they never hide the room; the far walls are.
 * From inside, all four are.
 */

const COLOURS = {
  floor: 0xd6c9b4,
  wall: 0xf2efe9,
  edge: 0x5f5f5f,
  grid: 0xa99d89,
  // A wooden door, and a window as bright as the daylight behind it: the brown and the blue of the outline (US-31).
  door: 0x8b5a2b,
  window: 0xbfe3f7,
};

// The grid is lifted a little off the floor so the two do not flicker where they overlap.
const GRID_LIFT = 0.002;
// A door or a window is that far in front of its wall, in metres, for the same reason.
const OPENING_LIFT = 0.005;

/** One wall: a plane that faces into the room, at the given place and turned about the vertical axis. */
function wall(name: string, width: number, height: number, position: [number, number, number], turn: number, look: MeshLambertMaterial) {
  const mesh = new Mesh(new PlaneGeometry(width, height), look);
  mesh.name = name;
  mesh.position.set(...position);
  mesh.rotation.y = turn;
  return mesh;
}

/**
 * Lines on the floor every metre, along both directions. They are counted from the corner, not
 * from the middle, so that the squares along a wall can be counted against the real room.
 */
function floorGrid({ width_m, length_m }: RoomSize) {
  const halfWidth = width_m / 2;
  const halfLength = length_m / 2;
  const points: number[] = [];
  for (let x = 0; x <= width_m; x++) points.push(x - halfWidth, 0, -halfLength, x - halfWidth, 0, halfLength);
  for (let z = 0; z <= length_m; z++) points.push(-halfWidth, 0, z - halfLength, halfWidth, 0, z - halfLength);

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(points, 3));
  const grid = new LineSegments(geometry, new LineBasicMaterial({ color: COLOURS.grid }));
  grid.name = "floor-grid";
  grid.position.y = GRID_LIFT;
  return grid;
}

/** The twelve edges of the room, which show where the walls nearest the camera would be. */
function roomEdges({ width_m, length_m, height_m }: RoomSize) {
  const box = new BoxGeometry(width_m, height_m, length_m);
  const edges = new LineSegments(new EdgesGeometry(box), new LineBasicMaterial({ color: COLOURS.edge }));
  box.dispose();
  edges.name = "room-edges";
  // The box is centred on itself, so it is lifted half its height to stand on the floor.
  edges.position.set(0, height_m / 2, 0);
  return edges;
}

function emptyRoom(room: RoomSize) {
  const { width_m: w, length_m: l, height_m: h } = room;
  const group = new Group();
  group.name = "room";

  // The floor is centred on the origin already; only turning it to lie flat is left to do.
  const floor = new Mesh(new PlaneGeometry(w, l), new MeshLambertMaterial({ color: COLOURS.floor }));
  floor.name = "floor";
  floor.rotation.x = -Math.PI / 2;

  const paint = new MeshLambertMaterial({ color: COLOURS.wall });
  group.add(
    floor,
    wall("wall-back", w, h, [0, h / 2, -l / 2], 0, paint),
    wall("wall-front", w, h, [0, h / 2, l / 2], Math.PI, paint),
    wall("wall-left", l, h, [-w / 2, h / 2, 0], Math.PI / 2, paint),
    wall("wall-right", l, h, [w / 2, h / 2, 0], -Math.PI / 2, paint),
    floorGrid(room),
    roomEdges(room),
  );
  return group;
}

/**
 * The pieces of a straight line on the floor that are on the floor of the room: the line is cut where
 * it crosses a wall, and a piece is kept if its middle is on the floor (a piece along a wall is).
 */
function onFloor(room: Room, start: Point, end: Point): [Point, Point][] {
  const corners = roomCorners(room);
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  // Where the line crosses each wall, as a share of the way from its start to its end.
  const cuts = [0, 1];
  corners.forEach((a, index) => {
    const b = corners[(index + 1) % corners.length];
    const [ex, ez] = [b.x - a.x, b.z - a.z];
    const across = dx * ez - dz * ex;
    // A wall that runs along the line does not cut it.
    if (Math.abs(across) < 1e-12) return;
    const t = ((a.x - start.x) * ez - (a.z - start.z) * ex) / across;
    const u = ((a.x - start.x) * dz - (a.z - start.z) * dx) / across;
    if (t > 0 && t < 1 && u >= -1e-9 && u <= 1 + 1e-9) cuts.push(t);
  });
  cuts.sort((p, q) => p - q);

  const at = (t: number): Point => ({ x: start.x + t * dx, z: start.z + t * dz });
  const pieces: [Point, Point][] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    if (cuts[i + 1] - cuts[i] < 1e-9 || !isOnFloor(at((cuts[i] + cuts[i + 1]) / 2), room)) continue;
    const last = pieces.at(-1);
    // Pieces that follow on from each other are one line.
    if (last && Math.hypot(last[1].x - at(cuts[i]).x, last[1].z - at(cuts[i]).z) < 1e-9) last[1] = at(cuts[i + 1]);
    else pieces.push([at(cuts[i]), at(cuts[i + 1])]);
  }
  return pieces;
}

/** The lines on the floor of a room that is not a rectangle: every metre each way from the back left corner of its overall rectangle, as in a rectangle, and only on the floor. */
function shapedFloorGrid(room: Room) {
  const [left, back] = [-room.width_m / 2, -room.length_m / 2];
  const points: number[] = [];
  const add = (start: Point, end: Point) => {
    for (const [from, to] of onFloor(room, start, end)) points.push(from.x, 0, from.z, to.x, 0, to.z);
  };
  for (let x = 0; x <= room.width_m; x++) add({ x: left + x, z: back }, { x: left + x, z: -back });
  for (let z = 0; z <= room.length_m; z++) add({ x: left, z: back + z }, { x: -left, z: back + z });

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(points, 3));
  const grid = new LineSegments(geometry, new LineBasicMaterial({ color: COLOURS.grid }));
  grid.name = "floor-grid";
  grid.position.y = GRID_LIFT;
  return grid;
}

/** The edges of a room that is not a rectangle: its outline on the floor and at the ceiling, and a line up each corner. */
function shapedRoomEdges(room: Room) {
  const corners = roomCorners(room);
  const h = room.height_m;
  const points: number[] = [];
  corners.forEach((a, index) => {
    const b = corners[(index + 1) % corners.length];
    points.push(a.x, 0, a.z, b.x, 0, b.z, a.x, h, a.z, b.x, h, b.z, a.x, 0, a.z, a.x, h, a.z);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(points, 3));
  const edges = new LineSegments(geometry, new LineBasicMaterial({ color: COLOURS.edge }));
  edges.name = "room-edges";
  return edges;
}

/**
 * A room that is not a rectangle (US-30): a floor of its shape, and one wall for each of its walls, named
 * by the letter of the wall ("wall-a" is the back wall that starts at the back left corner), each facing
 * into the room. As in a rectangle, a wall is drawn on the side that faces the room only, so the walls
 * nearest the camera are seen through.
 */
function shapedRoom(room: Room) {
  const h = room.height_m;
  const group = new Group();
  group.name = "room";

  // The shape is drawn in x and y, and the floor is turned to lie flat, which takes y to -z.
  const outline = new Shape(roomCorners(room).map(({ x, z }) => new Vector2(x, -z)));
  const floor = new Mesh(new ShapeGeometry(outline), new MeshLambertMaterial({ color: COLOURS.floor }));
  floor.name = "floor";
  floor.rotation.x = -Math.PI / 2;

  const paint = new MeshLambertMaterial({ color: COLOURS.wall });
  const walls = roomWalls(room).map((each) =>
    wall(
      `wall-${each.letter}`,
      each.length_m,
      h,
      [(each.from.x + each.to.x) / 2, h / 2, (each.from.z + each.to.z) / 2],
      (wallFacing(each) * Math.PI) / 180,
      paint,
    ),
  );
  group.add(floor, ...walls, shapedFloorGrid(room), shapedRoomEdges(room));
  return group;
}

/**
 * The doors and windows of the room (US-31), each a panel on its wall, facing into the room as the wall
 * does, with a frame round it: a door brown, from the floor up, and a window light blue, from its sill to
 * its top. A panel is drawn on the side that faces the room only, as a wall is, so the doors and windows
 * of the walls nearest the camera are seen through too; their frames are lines, which show from both
 * sides. They are named as the user knows them: "door-1", "window-2", and the frame "door-1-frame".
 */
function doorsAndWindows(room: Room): Object3D[] {
  const openings = room.openings ?? [];
  const names = openingNames(openings).map((name) => name.toLowerCase().replace(" ", "-"));
  return openings.flatMap((opening, index) => {
    const placed = placeOpening(room, opening);
    if (!placed) return [];
    const { bottom, top } = openingHeights(opening.kind, room.height_m);
    const into = inwards(placed.wall);
    const plane = new PlaneGeometry(opening.width_m, top - bottom);
    const look = opening.kind === "door" ? new MeshLambertMaterial({ color: COLOURS.door }) : new MeshBasicMaterial({ color: COLOURS.window });
    const panel = new Mesh(plane, look);
    panel.name = names[index];
    panel.position.set((placed.from.x + placed.to.x) / 2 + into.x * OPENING_LIFT, (bottom + top) / 2, (placed.from.z + placed.to.z) / 2 + into.z * OPENING_LIFT);
    panel.rotation.y = (wallFacing(placed.wall) * Math.PI) / 180;
    const frame = new LineSegments(new EdgesGeometry(plane), new LineBasicMaterial({ color: COLOURS.edge }));
    frame.name = `${names[index]}-frame`;
    frame.position.copy(panel.position);
    frame.rotation.copy(panel.rotation);
    return [panel, frame];
  });
}

/** Light from the sky and from one side, so that walls facing different ways are not the same shade. */
function lights() {
  const sky = new HemisphereLight(0xffffff, 0xb9b1a3, 2.4);
  const sun = new DirectionalLight(0xffffff, 1.8);
  sun.position.set(-3, 8, 5);
  sky.name = "sky-light";
  sun.name = "side-light";
  return [sky, sun];
}

/** An empty room of the given size and shape: floor, walls, doors and windows, and lights, with nothing in it yet. */
export function createRoomScene(room: Room): Scene {
  const scene = new Scene();
  const group = room.shape ? shapedRoom(room) : emptyRoom(room);
  // A room without doors and windows is the room it was before rooms had them (US-31).
  const openings = doorsAndWindows(room);
  if (openings.length > 0) group.add(...openings);
  scene.add(group, ...lights());
  return scene;
}

/**
 * Frees what an object and everything in it holds on the graphics card: the scene, or a group of
 * furniture. Call it when it is no longer used. A geometry or material that several parts share
 * is freed more than once, which does no harm.
 */
export function disposeObject(root: Object3D) {
  root.traverse((object) => {
    if (!(object instanceof Mesh || object instanceof LineSegments)) return;
    object.geometry.dispose();
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      material.dispose();
    }
  });
}
