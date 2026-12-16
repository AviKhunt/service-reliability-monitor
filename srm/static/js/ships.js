// The ships. Each is drawn around the middle of its waterline, bow to the right, about 230 wide.
//
// A ship has three parts: the body, which is dark until the light finds it, the windows, which
// always glow, and the mast with the flag. The darkness is a copy of the body in one color that
// lies on top. Safari ignores CSS filters inside of drawings, so those cannot do it.

import { drawFlag, STATE_FLAGS } from "./flags.js";
import { box, svg } from "./dom.js";

const WHITE = "#f2f6f8";
const SHADE = "#c3d0da";
const CARGO = ["#d8322a", "#1f5fbf", "#ef7d22", "#2c8f6b", "#c9d4dc", "#8c2f5a", "#ffcb1f"];

const area = (fill, points) => svg("polygon", { fill, points });
const line = (d, width, stroke = WHITE) => svg("path", { d, stroke, "stroke-width": width, fill: "none" });

function house(x, deck, funnel) {
  return [
    box(WHITE, x, deck - 42, 28, 42),
    box(SHADE, x + 20, deck - 42, 8, 42),
    box(WHITE, x - 6, deck - 50, 40, 9),
    box(funnel, x + 32, deck - 30, 12, 30),
    box(WHITE, x + 32, deck - 24, 12, 5),
  ];
}

const houseWindows = (x, deck) => [
  [x - 3, deck - 47, 33, 3],
  [x + 4, deck - 34, 4, 4],
  [x + 12, deck - 34, 4, 4],
  [x + 4, deck - 22, 4, 4],
  [x + 12, deck - 10, 4, 4],
];

function containerShip({ hull, stacks }) {
  const boxes = stacks.flatMap((height, column) =>
    Array.from({ length: height }, (_, row) =>
      box(CARGO[(column * 3 + row * 5) % CARGO.length], -46 + column * 16.5, -47 - row * 9, 15.5, 8.2),
    ),
  );
  return {
    body: [
      ...boxes,
      ...house(-98, -38, hull),
      area(hull, "-111,-38 -105,0 91,0 119,-47 84,-38"),
      area("#7d1c18", "-107,-9 -105,0 91,0 97,-9"),
    ],
    windows: houseWindows(-98, -38),
    name: [-4, -16],
    mast: [-84, -88, 26],
  };
}

function freighter() {
  // Packages of every size, which is what npm is.
  const crates = [
    [-34, 22, 18], [-34, 14, 12, 18], [-10, 26, 14], [-8, 18, 16, 14], [18, 16, 24], [36, 20, 11],
    [36, 13, 13, 11], [-12, 12, 9, 30],
  ];
  return {
    body: [
      ...crates.flatMap(([x, width, height, up = 0], index) => {
        const top = -31 - up - height;
        const color = index % 3 === 1 ? "#e8b765" : index % 3 === 2 ? "#c9913f" : "#d8322a";
        return [box(color, x, top, width, height), box("#0b1e3f55", x + width / 2 - 1, top, 2, height)];
      }),
      ...house(-80, -30, "#d8322a"),
      area("#8f241e", "-92,-31 -86,0 72,0 97,-39 66,-31"),
      area("#4d120f", "-88,-8 -86,0 72,0 77,-8"),
    ],
    windows: houseWindows(-80, -30),
    name: [-4, -13],
    mast: [-66, -80, 24],
  };
}

function bulkCarrier() {
  const cranes = [-36, 2, 40];
  return {
    body: [
      ...cranes.flatMap((x) => [
        box("#ffcb1f", x, -80, 5, 46),
        line(`M${x + 3} -78L${x + 30} -50`, 3, "#ffcb1f"),
        box(SHADE, x + 8, -41, 24, 7),
      ]),
      ...house(-98, -34, "#2c6fb5"),
      area("#24507f", "-111,-34 -105,0 91,0 117,-43 84,-34"),
      area("#7d1c18", "-107,-8 -105,0 91,0 96,-8"),
    ],
    windows: houseWindows(-98, -34),
    name: [-4, -14],
    mast: [-84, -84, 26],
  };
}

function pilotBoat() {
  return {
    body: [
      area(WHITE, "-34,-27 -27,-55 14,-55 34,-27"),
      area("#12305c", "-23,-50 10,-50 22,-38 -26,-38"),
      box(SHADE, -14, -62, 16, 7),
      area("#ef7d22", "-72,-27 -62,0 60,0 90,-35 42,-27"),
      area("#9c4a0b", "-65,-8 -62,0 60,0 67,-8"),
      line("M-76 -1H-112M-82 -6H-126", 2.5, "#9db9d6"),
    ],
    windows: [[-20, -48, 12, 8], [-4, -48, 12, 8]],
    name: [2, -12],
    mast: [-6, -62, 24],
  };
}

function yacht() {
  return {
    body: [
      area(WHITE, "0,-122 0,-27 -50,-27"),
      area(SHADE, "8,-112 8,-25 62,-22"),
      box(WHITE, 2, -126, 4, 110),
      box("#8a5a2b", -26, -22, 34, 6),
      area("#10284d", "-66,-18 -50,0 46,0 76,-23"),
    ],
    windows: [[-20, -21, 7, 4], [-8, -21, 7, 4]],
    name: [4, -5],
    nameSize: 13,
    mast: [4, -126, 18],
  };
}

const KINDS = {
  "github-api": () => containerShip({ hull: "#1d2126", stacks: [2, 4, 4, 5, 4, 4, 3, 2] }),
  "npm-registry": freighter,
  pypi: bulkCarrier,
  "docker-hub": () => containerShip({ hull: "#1c6fb0", stacks: [5, 6, 6, 6, 6, 6, 5, 4] }),
  "cloudflare-dns": pilotBoat,
  "hugging-face": yacht,
};
const OTHERS = [bulkCarrier, freighter, () => containerShip({ hull: "#2c8f6b", stacks: [3, 4, 3, 5, 3, 2] })];

export function drawShip(name, label, index, { dark = false } = {}) {
  const { body, windows, name: [x, y], nameSize = 16, mast: [mastX, mastY, height] } =
    (KINDS[name] ?? OTHERS[index % OTHERS.length])();
  const lettering = svg("text", { class: "hull-name", x, y, "font-size": nameSize, text: label });
  const flagPlace = svg("g", { transform: `translate(${mastX - 35} ${mastY - height})` });
  const lit = svg("g", { class: "ship-body" }, ...body, lettering);
  const shade = lit.cloneNode(true);
  shade.setAttribute("class", "ship-shade");
  const hull = svg(
    "g",
    { class: "ship-float" },
    lit,
    ...(dark ? [shade] : []),
    svg("g", { class: "ship-windows" }, ...windows.map((frame) => box("#ffd968", ...frame))),
    line(`M${mastX} ${mastY}V${mastY - height}`, 2.5),
    flagPlace,
  );
  return {
    hull,
    top: mastY - height,
    raise(state) {
      flagPlace.replaceChildren(drawFlag(STATE_FLAGS[state]));
      flagPlace.firstChild.setAttribute("transform", "scale(1.14)");
    },
  };
}
