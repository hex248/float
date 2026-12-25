// judged on screen under the page's lights, not from a swatch
export const CLAY = {
  red: "#e8202a",
  orange: "#ff6a00",
  yellow: "#ffb800",
  green: "#12a150",
  blue: "#1261e6",
  violet: "#7a35e0",
  pink: "#f0408c",
  white: "#fff6ea",
  ink: "#1d1a22",
} as const;

export const FLOAT = [CLAY.red, CLAY.yellow, CLAY.blue, CLAY.pink, CLAY.green] as const;

// a shadow keeps some of the colour that casts it
export const SHADOW = "#5a2a4a";
