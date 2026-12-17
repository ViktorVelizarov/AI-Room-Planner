import {
  Box3,
  type BufferGeometry,
  DirectionalLight,
  FrontSide,
  HemisphereLight,
  LineSegments,
  type Material,
  Mesh,
  MeshLambertMaterial,
  Object3D,
  Scene,
  Vector3,
} from "three";
import { describe, expect, it, vi } from "vitest";
import type { RoomSize } from "../shared/room";
import { floorArea, isOnFloor, roomWalls, type Room } from "../shared/room-shape";
import { createRoomScene, disposeObject } from "./room-scene";

const room: RoomSize = { width_m: 6, length_m: 4.5, height_m: 2.5 };

const ROOMS: RoomSize[] = [
  room,
  { width_m: 1, length_m: 1, height_m: 2 },
  { width_m: 20, length_m: 20, height_m: 5 },
  { width_m: 3.25, length_m: 12.5, height_m: 3.4 },
];

/** A named part of the room, such as "floor" or "wall-left". */
function part<T extends Object3D = Mesh>(scene: Scene, name: string): T {
  const found = scene.getObjectByName(name);
  if (!found) throw new Error(`The room has no part called ${name}`);
  return found as T;
}

const boxOf = (object: Object3D) => new Box3().setFromObject(object);

/** Turning a wall leaves rounding errors of about 1e-16, so numbers are compared to six decimals. */
function expectNear(actual: number[], expected: number[], message: string) {
  expect(actual.length, message).toBe(expected.length);
  expected.forEach((value, index) => expect(actual[index], message).toBeCloseTo(value, 6));
}

/** The way the front of a flat part faces in the room, after it has been placed. */
const facing = (mesh: Mesh) => new Vector3(0, 0, 1).transformDirection(mesh.matrixWorld);

const WALLS = ["wall-back", "wall-front", "wall-left", "wall-right"];

describe("createRoomScene", () => {
  it("fills exactly the size that was entered, centred on the middle of the floor", () => {
    for (const size of ROOMS) {
      const box = boxOf(part(createRoomScene(size), "room"));
      const where = JSON.stringify(size);

      expectNear(box.min.toArray(), [-size.width_m / 2, 0, -size.length_m / 2], where);
      expectNear(box.max.toArray(), [size.width_m / 2, size.height_m, size.length_m / 2], where);
    }
  });

  it("has a floor as wide and as long as the room, lying flat at the bottom around the origin", () => {
    for (const size of ROOMS) {
      const floor = boxOf(part(createRoomScene(size), "floor"));
      const where = JSON.stringify(size);

      expectNear(floor.min.toArray(), [-size.width_m / 2, 0, -size.length_m / 2], where);
      expectNear(floor.max.toArray(), [size.width_m / 2, 0, size.length_m / 2], where);
    }
  });

  it("has four walls, each as high as the room and as long as the side it stands on", () => {
    // Each wall's extent as [min x, min y, min z, max x, max y, max z].
    const extent = (scene: Scene, name: string) => {
      const box = boxOf(part(scene, name));
      return [...box.min.toArray(), ...box.max.toArray()];
    };

    for (const size of ROOMS) {
      const scene = createRoomScene(size);
      const where = JSON.stringify(size);
      const { width_m: w, length_m: l, height_m: h } = size;

      // The back and front walls run along x and stand at the two ends of z; the left and right
      // walls run along z and stand at the two ends of x.
      expectNear(extent(scene, "wall-back"), [-w / 2, 0, -l / 2, w / 2, h, -l / 2], `back wall in ${where}`);
      expectNear(extent(scene, "wall-front"), [-w / 2, 0, l / 2, w / 2, h, l / 2], `front wall in ${where}`);
      expectNear(extent(scene, "wall-left"), [-w / 2, 0, -l / 2, -w / 2, h, l / 2], `left wall in ${where}`);
      expectNear(extent(scene, "wall-right"), [w / 2, 0, -l / 2, w / 2, h, l / 2], `right wall in ${where}`);
    }
  });

  it("turns every wall to face into the room, and the floor to face up", () => {
    const scene = createRoomScene(room);
    scene.updateMatrixWorld(true);
    const expected: Record<string, number[]> = {
      "wall-back": [0, 0, 1],
      "wall-front": [0, 0, -1],
      "wall-left": [1, 0, 0],
      "wall-right": [-1, 0, 0],
      floor: [0, 1, 0],
    };

    for (const [name, direction] of Object.entries(expected)) {
      const normal = facing(part(scene, name));
      direction.forEach((value, axis) => expect(normal.getComponent(axis), name).toBeCloseTo(value, 6));
    }
  });

  it("points every wall at the middle of the room, from half the room's width or length away", () => {
    for (const size of ROOMS) {
      const scene = createRoomScene(size);
      scene.updateMatrixWorld(true);
      const middle = new Vector3(0, size.height_m / 2, 0);
      // How far each wall stands from the middle, straight along the way it faces.
      const distance: Record<string, number> = {
        "wall-back": size.length_m / 2,
        "wall-front": size.length_m / 2,
        "wall-left": size.width_m / 2,
        "wall-right": size.width_m / 2,
      };

      for (const name of WALLS) {
        const wall = part(scene, name);
        const towardsMiddle = middle.clone().sub(boxOf(wall).getCenter(new Vector3()));
        expect(facing(wall).dot(towardsMiddle), `${name} in ${JSON.stringify(size)}`).toBeCloseTo(distance[name], 6);
      }
    }
  });

  it("draws the walls and the floor on their front side only, so the near walls never block the view", () => {
    const scene = createRoomScene(room);

    for (const name of ["floor", ...WALLS]) {
      expect((part(scene, name).material as MeshLambertMaterial).side, name).toBe(FrontSide);
    }
  });

  it("marks every metre on the floor with a line each way, counted from the corner so the squares along a wall can be counted", () => {
    const grid = part<LineSegments>(createRoomScene(room), "floor-grid");
    const points = grid.geometry.getAttribute("position");
    const lines: { from: number[]; to: number[] }[] = [];
    for (let i = 0; i < points.count; i += 2) {
      lines.push({
        from: [points.getX(i), points.getZ(i)],
        to: [points.getX(i + 1), points.getZ(i + 1)],
      });
    }

    // 6 m wide, counted from the left wall at x = -3: lines at x = -3 to 3, running along the length.
    // 4.5 m long, counted from the back wall at z = -2.25: lines at z = -2.25, -1.25, -0.25, 0.75
    // and 1.75, running along the width.
    const acrossLength = lines.filter((line) => line.from[0] === line.to[0]);
    const acrossWidth = lines.filter((line) => line.from[1] === line.to[1]);
    expect(acrossLength.map((line) => line.from[0])).toEqual([-3, -2, -1, 0, 1, 2, 3]);
    expect(acrossWidth.map((line) => line.from[1])).toEqual([-2.25, -1.25, -0.25, 0.75, 1.75]);
    for (const line of acrossLength) expect([line.from[1], line.to[1]]).toEqual([-2.25, 2.25]);
    for (const line of acrossWidth) expect([line.from[0], line.to[0]]).toEqual([-3, 3]);
  });

  it("keeps the grid on the floor, inside the room", () => {
    for (const size of ROOMS) {
      const box = boxOf(part(createRoomScene(size), "floor-grid"));
      expect(box.min.y).toBeGreaterThan(0);
      expect(box.max.y).toBeLessThan(0.01);
      expect(box.min.x).toBeGreaterThanOrEqual(-size.width_m / 2 - 1e-9);
      expect(box.max.x).toBeLessThanOrEqual(size.width_m / 2 + 1e-9);
      expect(box.min.z).toBeGreaterThanOrEqual(-size.length_m / 2 - 1e-9);
      expect(box.max.z).toBeLessThanOrEqual(size.length_m / 2 + 1e-9);
    }
  });

  it("outlines the room, so the edges of the walls nearest the camera are still shown", () => {
    for (const size of ROOMS) {
      const box = boxOf(part(createRoomScene(size), "room-edges"));
      const where = JSON.stringify(size);

      expectNear(box.min.toArray(), [-size.width_m / 2, 0, -size.length_m / 2], where);
      expectNear(box.max.toArray(), [size.width_m / 2, size.height_m, size.length_m / 2], where);
    }
  });

  it("has light from the sky and from one side, or the room would be black", () => {
    const scene = createRoomScene(room);

    expect(scene.children.some((child) => child instanceof HemisphereLight)).toBe(true);
    expect(scene.children.some((child) => child instanceof DirectionalLight)).toBe(true);
  });

  it("makes each scene from its own parts, so freeing one does not affect another", () => {
    const first = createRoomScene(room);
    const second = createRoomScene(room);

    expect(part(first, "floor").geometry).not.toBe(part(second, "floor").geometry);
    expect(part(first, "floor").material).not.toBe(part(second, "floor").material);
    expect(part(first, "wall-back").material).not.toBe(part(second, "wall-back").material);
  });
});

describe("disposeObject", () => {
  it("frees every geometry and material of the scene", () => {
    const scene = createRoomScene(room);
    // The walls share one material, so the parts are collected as objects, each once.
    const held = new Set<BufferGeometry | Material>();
    scene.traverse((object) => {
      if (!(object instanceof Mesh || object instanceof LineSegments)) return;
      held.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) held.add(material);
    });
    const freed = new Set<unknown>();
    for (const item of held) vi.spyOn(item, "dispose").mockImplementation(() => void freed.add(item));

    disposeObject(scene);

    // Seven shapes (floor, four walls, grid, edges) and four materials (floor, wall paint, grid, edges).
    expect(held.size).toBeGreaterThanOrEqual(11);
    for (const item of held) expect(freed.has(item), item.type).toBe(true);
  });
});

describe("createRoomScene for a room that is not a rectangle (US-30)", () => {
  const SHAPED: Room[] = [
    { width_m: 4, length_m: 5, height_m: 2.5, shape: { kind: "l_shape", walls_m: { b: 2, c: 1.5 } } },
    { width_m: 6, length_m: 5, height_m: 3, shape: { kind: "t_shape", walls_m: { b: 2, c: 2, e: 1.5 } } },
    { width_m: 6, length_m: 5, height_m: 2.5, shape: { kind: "u_shape", walls_m: { a: 2, b: 2, c: 1.5 } } },
    { width_m: 4, length_m: 5, height_m: 2.5, shape: { kind: "angled_corner", walls_m: { a: 3, c: 4 } } },
    { width_m: 3.25, length_m: 7.3, height_m: 2.4, shape: { kind: "l_shape", walls_m: { b: 4.35, c: 1.15 } } },
  ];
  const where = (room: Room) => `${room.shape!.kind} ${room.width_m} x ${room.length_m}`;

  it("fills the overall size, centred on the middle of it, as a rectangle does", () => {
    for (const room of SHAPED) {
      const box = boxOf(part(createRoomScene(room), "room"));
      expectNear(box.min.toArray(), [-room.width_m / 2, 0, -room.length_m / 2], where(room));
      expectNear(box.max.toArray(), [room.width_m / 2, room.height_m, room.length_m / 2], where(room));
    }
  });

  it("has a floor of the shape: as big as the floor, lying flat, facing up, and only where the floor is", () => {
    for (const room of SHAPED) {
      const scene = createRoomScene(room);
      scene.updateMatrixWorld(true);
      const floor = part(scene, "floor");
      const position = floor.geometry.getAttribute("position");
      const index = floor.geometry.getIndex();
      const corner = (i: number) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(floor.matrixWorld);
      let area = 0;
      const count = index ? index.count : position.count;
      for (let i = 0; i < count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => corner(index ? index.getX(i + k) : i + k));
        const normal = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a));
        area += normal.length() / 2;
        // Each triangle faces up, lies on the floor, and its middle is on the floor of the room.
        expect(normal.y, where(room)).toBeGreaterThan(0);
        for (const point of [a, b, c]) expect(point.y, where(room)).toBeCloseTo(0, 9);
        const middle = a.clone().add(b).add(c).divideScalar(3);
        expect(isOnFloor({ x: middle.x, z: middle.z }, room), where(room)).toBe(true);
      }
      expect(area, where(room)).toBeCloseTo(floorArea(room), 6);
    }
  });

  it("has a wall for each wall of the shape, named by its letter, as long as it and as high as the room, standing on it", () => {
    for (const room of SHAPED) {
      const scene = createRoomScene(room);
      scene.updateMatrixWorld(true);
      const walls = roomWalls(room);
      expect(scene.getObjectByName("wall-back"), where(room)).toBeUndefined();
      for (const wall of walls) {
        const mesh = part(scene, `wall-${wall.letter}`);
        const box = boxOf(mesh);
        const name = `${where(room)} ${wall.letter}`;
        expectNear([box.min.y, box.max.y], [0, room.height_m], name);
        // The ends of the wall are where the wall of the shape starts and ends.
        expectNear([box.min.x, box.max.x], [Math.min(wall.from.x, wall.to.x), Math.max(wall.from.x, wall.to.x)], name);
        expectNear([box.min.z, box.max.z], [Math.min(wall.from.z, wall.to.z), Math.max(wall.from.z, wall.to.z)], name);
      }
      const named = new Set<string>();
      scene.traverse((object) => {
        if (object.name.startsWith("wall-")) named.add(object.name);
      });
      expect(named.size, where(room)).toBe(walls.length);
    }
  });

  it("turns every wall to face onto the floor, and draws it on that side only", () => {
    for (const room of SHAPED) {
      const scene = createRoomScene(room);
      scene.updateMatrixWorld(true);
      for (const wall of roomWalls(room)) {
        const mesh = part(scene, `wall-${wall.letter}`);
        const normal = facing(mesh);
        const middle = boxOf(mesh).getCenter(new Vector3());
        const name = `${where(room)} ${wall.letter}`;
        expect(isOnFloor({ x: middle.x + normal.x * 0.05, z: middle.z + normal.z * 0.05 }, room), name).toBe(true);
        expect(isOnFloor({ x: middle.x - normal.x * 0.05, z: middle.z - normal.z * 0.05 }, room), name).toBe(false);
        expect((mesh.material as MeshLambertMaterial).side, name).toBe(FrontSide);
      }
    }
  });

  it("marks every metre on the floor from the back left corner, and only on the floor", () => {
    for (const room of SHAPED) {
      const grid = part<LineSegments>(createRoomScene(room), "floor-grid");
      const points = grid.geometry.getAttribute("position");
      expect(points.count, where(room)).toBeGreaterThan(0);
      for (let i = 0; i < points.count; i += 2) {
        const [from, to] = [new Vector3().fromBufferAttribute(points, i), new Vector3().fromBufferAttribute(points, i + 1)];
        // Each line runs along x or along z, a whole number of metres from the back left corner.
        const alongZ = from.x === to.x;
        expect(alongZ || from.z === to.z, where(room)).toBe(true);
        const metres = alongZ ? from.x + room.width_m / 2 : from.z + room.length_m / 2;
        expect(Math.abs(metres - Math.round(metres)), where(room)).toBeLessThan(1e-6);
        // Every point of it is on the floor.
        for (let t = 0; t <= 1; t += 0.125) {
          const p = from.clone().lerp(to, t);
          expect(isOnFloor({ x: p.x, z: p.z }, room, 1e-6), `${where(room)} ${p.x}, ${p.z}`).toBe(true);
        }
      }
    }
  });

  it("outlines the floor and the ceiling of the shape, with a line up each corner", () => {
    const room = SHAPED[0];
    const edges = part<LineSegments>(createRoomScene(room), "room-edges");
    // Six walls: six lines on the floor, six at the ceiling, and six up the corners.
    expect(edges.geometry.getAttribute("position").count).toBe(6 * 3 * 2);
    const box = boxOf(edges);
    expectNear(box.min.toArray(), [-2, 0, -2.5], "L");
    expectNear(box.max.toArray(), [2, 2.5, 2.5], "L");
  });

  it("frees everything it holds, as a rectangle does", () => {
    const scene = createRoomScene(SHAPED[1]);
    const held = new Set<BufferGeometry | Material>();
    scene.traverse((object) => {
      if (!(object instanceof Mesh || object instanceof LineSegments)) return;
      held.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) held.add(material);
    });
    const freed = new Set<unknown>();
    for (const item of held) vi.spyOn(item, "dispose").mockImplementation(() => void freed.add(item));

    disposeObject(scene);

    for (const item of held) expect(freed.has(item), item.type).toBe(true);
  });
});

describe("createRoomScene with doors and windows (US-31)", () => {
  const door = { kind: "door" as const, wall: "c" as const, offset_m: 1, width_m: 0.9 };
  const window_ = { kind: "window" as const, wall: "a" as const, offset_m: 2, width_m: 1.5 };

  it("has nothing more in a room without them, and adds nothing to it", () => {
    const names = (scene: Scene) => {
      const found: string[] = [];
      scene.traverse((object) => found.push(object.name));
      return found;
    };
    // Three.js says so in the console when it is asked to add nothing.
    const complaints = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(names(createRoomScene({ ...room, openings: [] }))).toEqual(names(createRoomScene(room)));
    expect(complaints).not.toHaveBeenCalled();
    complaints.mockRestore();
  });

  it("puts a door and a window in their walls, at their places, facing into the room as the walls do", () => {
    const scene = createRoomScene({ ...room, openings: [door, window_] });
    scene.updateMatrixWorld(true);
    // The front wall runs from x = 3 to -3 at z = 2.25: the door is from x = 2 to 1.1, from the floor to 2 m.
    const doorBox = boxOf(part(scene, "door-1"));
    expectNear([doorBox.min.x, doorBox.max.x, doorBox.min.y, doorBox.max.y], [1.1, 2, 0, 2], "door");
    expect(doorBox.max.z).toBeCloseTo(2.25 - 0.005, 6);
    expectNear(facing(part(scene, "door-1")).toArray(), facing(part(scene, "wall-front")).toArray(), "door");
    // The back wall runs from x = -3 to 3 at z = -2.25: the window is from x = -1 to 0.5, from 0.9 to 2.1 m.
    const windowBox = boxOf(part(scene, "window-1"));
    expectNear([windowBox.min.x, windowBox.max.x, windowBox.min.y, windowBox.max.y], [-1, 0.5, 0.9, 2.1], "window");
    expect(windowBox.min.z).toBeCloseTo(-2.25 + 0.005, 6);
    expectNear(facing(part(scene, "window-1")).toArray(), facing(part(scene, "wall-back")).toArray(), "window");
  });

  it("draws a door brown and a window light blue, each on the side that faces the room, with a frame that shows from both sides", () => {
    const scene = createRoomScene({ ...room, openings: [door, window_] });
    const doorLook = part(scene, "door-1").material as MeshLambertMaterial;
    const windowLook = part(scene, "window-1").material as Material & { color: { getHex(): number } };
    expect(doorLook.color.getHex()).toBe(0x8b5a2b);
    expect(windowLook.color.getHex()).toBe(0xbfe3f7);
    expect([doorLook.side, windowLook.side]).toEqual([FrontSide, FrontSide]);
    for (const name of ["door-1-frame", "window-1-frame"]) {
      const frame = part<LineSegments>(scene, name);
      expect(frame).toBeInstanceOf(LineSegments);
      // Four sides, of two ends each.
      expect(frame.geometry.getAttribute("position").count, name).toBe(8);
      expectNear(boxOf(frame).min.toArray(), boxOf(part(scene, name.replace("-frame", ""))).min.toArray(), name);
    }
  });

  it("names them as the user knows them, numbered by kind, and keeps them in the room's group", () => {
    const scene = createRoomScene({ ...room, openings: [window_, door, { ...window_, wall: "b" as const, offset_m: 1 }] });
    const group = part<Object3D>(scene, "room");
    for (const name of ["window-1", "door-1", "window-2", "window-1-frame", "door-1-frame", "window-2-frame"]) {
      expect(group.getObjectByName(name), name).toBeDefined();
    }
  });

  it("puts one in the slanted wall of an angled corner, along it and facing into the room", () => {
    const angled: Room = { width_m: 4, length_m: 5, height_m: 2.5, shape: { kind: "angled_corner", walls_m: { a: 3, c: 4 } }, openings: [{ ...door, wall: "b", offset_m: 0.2 }] };
    const scene = createRoomScene(angled);
    scene.updateMatrixWorld(true);
    const panel = part(scene, "door-1");
    const wall = roomWalls(angled)[1];
    const along = new Vector3(wall.to.x - wall.from.x, 0, wall.to.z - wall.from.z).normalize();
    // The middle of the door is 0.2 + 0.45 m along the wall from its left end, and a little into the room.
    const middle = new Vector3(wall.from.x, 1, wall.from.z).addScaledVector(along, 0.65);
    expectNear([panel.position.x, panel.position.z], [middle.x - along.z * 0.005, middle.z + along.x * 0.005], "slanted");
    expectNear(facing(panel).toArray(), facing(part(scene, "wall-b")).toArray(), "slanted");
  });

  it("keeps a door and a window under the ceiling of a low room", () => {
    const scene = createRoomScene({ width_m: 4, length_m: 4, height_m: 2, openings: [door, window_] });
    expect(boxOf(part(scene, "door-1")).max.y).toBeCloseTo(1.9, 6);
    expect(boxOf(part(scene, "window-1")).max.y).toBeCloseTo(1.9, 6);
  });

  it("frees what the doors and windows hold, with the rest of the room", () => {
    const scene = createRoomScene({ ...room, openings: [door, window_] });
    const panel = part(scene, "door-1");
    const freed = vi.spyOn(panel.geometry as BufferGeometry, "dispose");
    disposeObject(scene);
    expect(freed).toHaveBeenCalled();
  });
});
