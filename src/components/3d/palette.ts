// Bright daylight pastels for the 3D view, with clear contrast between
// ground, paths, walls and roofs so nothing blends together.
export const P = {
  sky: "#EEF6FB", // pale daylight blue
  fog: "#EEF6FB",
  ground: "#B9DFA8", // fresh grass
  groundFar: "#9FCF8F",
  path: "#F7EBD5", // light sand
  pathEdge: "#DCC9A8",
  plaza: "#F1E4CC",
  water: "#7CC3E8",
  waterRim: "#D8CCB6", // stone edge
  wood: "#C99E74",
  building: "#FCFBF8", // warm white walls
  base: "#D9D3C7", // plinth
  ledge: "#F1EFF5",
  roof: "#A9A6BC", // darker roofs for contrast
  roofUnit: "#CBC8D8",
  glass: "#5F86AC", // window strips
  door: "#7A88A3",
  glass2: "#CFE3F3",
  lilac: "#D6C3EE",
  mint: "#B6E3CB",
  peach: "#FFD3AE",
  rose: "#FFC9C9",
  hall: "#FFF0DD",
  laundry: "#A9D5F2", // laundry buildings
  laundryRoof: "#7DBDE8",
  trunk: "#A9825C",
  leaves: ["#7FC47A", "#6DB473", "#97D08A", "#5FA86C", "#88C98B"],
  leaf: "#8CCB8A",
  // machine states
  idle: "#E3DFEE",
  running: "#5DB8EE",
  done: "#FFB36B",
  mine: "#B99AD8",
  ping: "#FF8F8F",
  // room
  floorA: "#FFF8F0",
  floorB: "#E4DAF0",
  grout: "#D6CCE2",
  wall: "#F8F3EB",
  wallSide: "#F1E8F3",
  wallAccent: "#C9E7DF",
  skirting: "#E4D9CB",
  washer: "#FDFCFF",
  dryer: "#FFF6EC",
  panel: "#E7E3F1",
  panelDryer: "#F3E3D2",
  chrome: "#C7CCD8",
  doorGlass: "#2F3B52",
} as const;
