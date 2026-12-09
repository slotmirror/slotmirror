/**
 * Control characters, ANSI escapes among them, and the line and paragraph separators. A calendar
 * title must not move the cursor or start a line.
 */
// oxlint-disable-next-line no-control-regex -- matching control characters is the point.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

/**
 * Characters that show nothing or change how other text shows. A bidi override can make a title
 * read as another text.
 * - Bidi marks, embeddings, overrides and isolates: U+061C, U+200E, U+200F, U+202A to U+202E,
 *   U+2066 to U+2069.
 * - Zero-width and invisible characters: U+00AD, U+180E, U+200B to U+200D, U+2060 to U+2065,
 *   U+FEFF, the Hangul fillers U+115F, U+1160, U+3164 and U+FFA0.
 * - Variation selectors U+FE00 to U+FE0F, interlinear annotation U+FFF9 to U+FFFB, and the tag
 *   characters U+E0000 to U+E007F.
 */
// U+1160 and the variation selectors stand outside the class: next to another character in one
// class they would read as one combined character.
const INVISIBLE =
  /[\u00ad\u061c\u115f\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\u3164\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}]|[\ufe00-\ufe0f]|\u1160/gu;

/** A value for the terminal: control characters become spaces, invisible characters go. */
export function plain(text: string): string {
  return text.replace(CONTROL, " ").replace(INVISIBLE, "");
}

/** A table with a header row, columns separated by two spaces. */
export function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  const cells = [header, ...rows].map((row) => row.map(plain));
  const widths = header.map((_, column) =>
    Math.max(...cells.map((row) => row[column]?.length ?? 0)),
  );
  return cells.map((row) =>
    row
      .map((cell, column) => cell.padEnd(widths[column] ?? 0))
      .join("  ")
      .trimEnd(),
  );
}

export const yesNo = (value: boolean): string => (value ? "yes" : "no");

export const orDash = (value: string | number | null | undefined): string =>
  value === null || value === undefined ? "-" : String(value);
