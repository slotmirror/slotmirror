import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The contrast of the colour tokens in `public/next/base.css`, in both modes (WCAG 2.2: 4.5:1 for
 * text, 1.4.3; 3:1 for icons, 1.4.11).
 */
type Rgb = [number, number, number]; // linear light, 0 to 1
type Mode = "light" | "dark";

const css = readFileSync(join(import.meta.dirname, "..", "public", "next", "base.css"), "utf8");

/** An `oklch()` colour or `white` in linear sRGB, clipped to the gamut (CSS Color 4, OKLab). */
function parse(colour: string): Rgb {
  if (colour === "white") return [1, 1, 1];
  const parts = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/.exec(colour);
  if (!parts) throw new Error(`not an opaque oklch colour: ${colour}`);
  const lightness = Number(parts[1]) / 100;
  const hue = (Number(parts[3]) * Math.PI) / 180;
  const a = Number(parts[2]) * Math.cos(hue);
  const b = Number(parts[2]) * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clip = (value: number) => Math.min(1, Math.max(0, value));
  return [
    clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** The value of `--name` in one mode, from its one `light-dark()` declaration. */
function token(name: string, mode: Mode): Rgb {
  const colour = String.raw`(oklch\([^)]*\)|white)`;
  const found = [
    ...css.matchAll(new RegExp(`^ {2}--${name}: light-dark\\(${colour}, ${colour}\\);`, "gm")),
  ];
  expect(found, `declarations of --${name}`).toHaveLength(1);
  return parse(found[0]?.[mode === "light" ? 1 : 2] ?? "");
}

const encode = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** `top` with `alpha` over `bottom`, as the browser paints a translucent fill. */
function over(top: Rgb, alpha: number, bottom: Rgb): Rgb {
  const mix = (i: 0 | 1 | 2) => decode(alpha * encode(top[i]) + (1 - alpha) * encode(bottom[i]));
  return [mix(0), mix(1), mix(2)];
}

function contrast(one: Rgb, other: Rgb): number {
  const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const [low = 0, high = 0] = [luminance(one), luminance(other)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

const MODES: Mode[] = ["light", "dark"];
const SURFACES = ["surface", "surface-raised", "fill-hover", "fill-selected"];

describe.each(MODES)("colour tokens in %s mode", (mode) => {
  const ratio = (text: string, fill: string) => contrast(token(text, mode), token(fill, mode));

  it.each(["text", "text-2", "text-3", "danger"])(
    "keeps --%s readable on every surface",
    (name) => {
      for (const fill of SURFACES) {
        expect(ratio(name, fill), `--${name} on --${fill}`).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it.each(["text", "text-2", "text-3"])("keeps --%s readable on the chrome", (name) => {
    expect(ratio(name, "chrome")).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps links and the labels of filled buttons readable", () => {
    expect(ratio("accent", "surface"), "link").toBeGreaterThanOrEqual(4.5);
    expect(ratio("on-accent", "accent"), "primary button").toBeGreaterThanOrEqual(4.5);
    expect(ratio("on-danger", "danger"), "destructive button").toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the ghost button and the menu entry in danger readable on their hover fill", () => {
    const danger = token("danger", mode);
    for (const fill of ["surface", "surface-raised"]) {
      const hover = over(danger, 0.09, token(fill, mode));
      expect(contrast(danger, hover), `on --${fill}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(["ok", "warn"])("keeps icons in --%s visible on the surfaces", (name) => {
    for (const fill of ["surface", "surface-raised"]) {
      expect(ratio(name, fill), `--${name} on --${fill}`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("the contrast calculation", () => {
  it("gives the reference values of WCAG", () => {
    const white: Rgb = [1, 1, 1];
    const grey = decode(0x76 / 255); // #767676, the lightest grey with 4.5:1 on white
    expect(contrast([0, 0, 0], white)).toBeCloseTo(21, 5);
    expect(contrast([grey, grey, grey], white)).toBeCloseTo(4.54, 2);
    expect(contrast(parse("oklch(100% 0 0)"), white)).toBeCloseTo(1, 3);
  });
});
