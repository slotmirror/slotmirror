/**
 * Control characters, ANSI escapes among them, and the line and paragraph separators. A calendar
 * title must not move the cursor or start a line.
 */
// oxlint-disable-next-line no-control-regex -- matching control characters is the point.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

/**
 * Invisible format characters: zero-width characters and marks (U+200B to U+200F), bidi
 * embeddings and overrides (U+202A to U+202E), the word joiner and bidi isolates (U+2060 to
 * U+2069), and the byte order mark. A bidi override can make a title read as another text.
 */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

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
