// Stylised layout of the University of Nottingham Malaysia campus, in metres.
// x = east, z = south, y = up. Origin = the round plaza in the middle.
//
// Landmarks are traced from the campus map (≈0.486 m per map pixel, plaza at
// pixel 760,615). Laundry buildings are placed from their real GPS position
// (blocks.lat / blocks.lng in the database), so they line up with the
// "must be at the laundry room" check.

const PX = 0.486;
const px = (x: number, y: number): [number, number] => [(x - 760) * PX, (y - 615) * PX];

// GPS of the plaza, fitted from the Nexus and Pangkor positions.
const PLAZA_LAT = 2.94587;
const PLAZA_LNG = 101.87496;
const M_PER_DEG_LAT = 110_540;
const M_PER_DEG_LNG = 111_320 * Math.cos((PLAZA_LAT * Math.PI) / 180);

export function gpsToXZ(lat: number, lng: number): [number, number] {
  return [(lng - PLAZA_LNG) * M_PER_DEG_LNG, -(lat - PLAZA_LAT) * M_PER_DEG_LAT];
}

export type Tone = "white" | "lilac" | "mint" | "peach" | "rose" | "hall";

export type BuildingSpec = {
  name?: string;
  x: number;
  z: number;
  w: number; // east-west size before rotation
  d: number; // north-south size before rotation
  h: number;
  rot?: number; // degrees, anticlockwise seen from above
  tone: Tone;
};

const b = (name: string | undefined, at: [number, number], w: number, d: number, h: number, rot: number, tone: Tone): BuildingSpec => ({
  name,
  x: at[0],
  z: at[1],
  w,
  d,
  h,
  rot,
  tone,
});

/** Teaching buildings around the plaza, the cafeteria and the halls. */
export const BUILDINGS: BuildingSpec[] = [
  // ring around the plaza
  b("Engineering", px(748, 425), 52, 40, 13, 0, "white"),
  b(undefined, px(625, 455), 46, 40, 12, 32, "white"),
  b(undefined, px(675, 395), 28, 26, 10, 20, "white"),
  b(undefined, px(535, 600), 78, 44, 12, 0, "lilac"), // the purple block in the photos
  b(undefined, px(500, 520), 30, 30, 10, 15, "white"),
  b("Faculty of Arts and Social Science", px(990, 505), 56, 44, 14, 40, "mint"),
  b("Block E", px(925, 645), 72, 22, 12, 8, "white"),
  b("Information Services", px(865, 705), 42, 24, 11, -20, "white"),
  b("Central Teaching 1", px(830, 795), 56, 40, 14, 22, "white"),
  b("Central Teaching 2", px(1015, 745), 52, 30, 13, -25, "mint"),
  b("Block G", px(965, 852), 30, 26, 10, 0, "white"),
  b(undefined, px(1060, 600), 40, 22, 10, -40, "white"),
  // south: food court and Block L
  b("UNM Cafeteria", px(905, 1010), 72, 52, 8, 10, "peach"),
  b("Block L", px(840, 1152), 36, 26, 10, 0, "white"),
  // halls of residence, south-east
  b("Tioman Hall", px(965, 1180), 54, 20, 16, 0, "hall"),
  b("Redang Hall", px(850, 1322), 62, 22, 16, 30, "hall"),
  b(undefined, px(985, 1300), 44, 18, 15, -10, "hall"),
  b("Pangkor Hall", px(1110, 1432), 62, 20, 16, -15, "hall"),
  b(undefined, px(1040, 1400), 40, 18, 15, 20, "hall"),
  // halls, north-east (around Nexus)
  b("Lankayan Hall", px(1200, 112), 52, 18, 16, 30, "hall"),
  b("Sipadan Hall", px(955, 215), 52, 18, 16, -20, "hall"),
  b("Perhentian Hall", px(1150, 300), 50, 18, 16, 35, "hall"),
  b(undefined, px(1270, 210), 44, 18, 15, -30, "hall"),
  b(undefined, px(1300, 300), 40, 18, 15, 25, "hall"),
  b(undefined, px(1085, 175), 34, 30, 12, 0, "white"),
  // west / north-west
  b(undefined, px(380, 520), 30, 26, 9, 20, "white"),
  b(undefined, px(190, 270), 70, 50, 10, 15, "white"),
  b(undefined, px(110, 380), 40, 24, 8, 0, "white"),
  b(undefined, px(380, 190), 50, 36, 10, -15, "white"),
];

/** The Trent Building: white, wide, with the clock tower; faces the lake. */
export const TRENT = { name: "Trent Building", x: px(640, 722)[0], z: px(640, 722)[1], rot: -35 };

/** The round plaza with the fountain. */
export const PLAZA = { x: 0, z: 0, r: 62 };

/** Nottingham Lake outline (x, z), traced from the map. */
export const LAKE: [number, number][] = [
  [292, 712], [360, 698], [440, 722], [520, 770], [600, 830], [670, 900], [730, 975], [775, 1060],
  [785, 1140], [750, 1205], [690, 1222], [640, 1190], [600, 1110], [560, 1030], [505, 960],
  [440, 905], [370, 860], [305, 815], [282, 760],
].map(([x, y]) => px(x, y));

/** Footpaths: straight segments between two points. */
export const PATHS: [[number, number], [number, number]][] = [
  [px(640, 722), px(700, 670)], // Trent → plaza
  [px(760, 740), px(850, 1000)], // plaza → cafeteria
  [px(850, 1000), px(905, 1260)], // cafeteria → south roundabout
  [px(905, 1260), px(1240, 1180)], // roundabout → east
  [px(905, 1260), px(940, 1480)], // roundabout → Pangkor
  [px(760, 490), px(740, 340)], // plaza → north
  [px(740, 340), px(1000, 240)], // north → Nexus
  [px(480, 940), px(600, 1300)], // lake west → south
];

/** Where the camera orbits around (middle of the campus). */
export const CAMPUS_CENTER: [number, number, number] = [30, 0, 150];

export function insideLake(x: number, z: number) {
  let inside = false;
  for (let i = 0, j = LAKE.length - 1; i < LAKE.length; j = i++) {
    const [xi, zi] = LAKE[i];
    const [xj, zj] = LAKE[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Small deterministic random generator, so trees don't move between visits. */
export function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}
