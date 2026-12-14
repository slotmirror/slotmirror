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
 * - Zero-width and invisible characters: U+00AD, U+034F, U+17B4, U+17B5, U+180E, U+200B,
 *   U+2060 to U+206F, U+FEFF, the Hangul fillers U+115F, U+1160, U+3164 and U+FFA0.
 * - Interlinear annotation U+FFF9 to U+FFFB, the tag characters U+E0000 to U+E007F and the
 *   variation selectors U+E0100 to U+E01EF.
 *
 * The joiners U+200C and U+200D and the variation selectors U+FE00 to U+FE0F stay on purpose.
 * They carry meaning: emoji sequences such as a family or a red heart, and Persian or Hindi text.
 *
 * The combining marks have their own class: the lint rule no-misleading-character-class reports a
 * combining mark that follows another character in one class.
 */
const INVISIBLE =
  /[\u00ad\u061c\u115f\u1160\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}]|[\u034f\u17b4\u17b5\u{e0100}-\u{e01ef}]/gu;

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

/** A time of an answer for a table: the date of an all-day time, else date and minutes. */
export function shortTime(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : value.slice(0, 16).replace("T", " ");
}
