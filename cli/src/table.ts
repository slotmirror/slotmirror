/** Control characters, ANSI escapes among them. A calendar title must not move the cursor. */
// oxlint-disable-next-line no-control-regex -- matching control characters is the point.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** A value for the terminal: control characters become spaces. */
export function plain(text: string): string {
  return text.replace(CONTROL, " ");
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
