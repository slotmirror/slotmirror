/**
 * The options of a command line. The parser uses no Node API, so that the commands also run in
 * the Workers test runtime. It accepts `--name value`, `--name=value` and, for a boolean, `--name`.
 * An option with `multiple` takes each repetition.
 */

export interface OptionSpec {
  type: "string" | "boolean";
  multiple?: boolean;
  /** The placeholder of the value in the help text, for example `DATE`. */
  value?: string;
  /** A one-letter alias, for example `h` for `--help`. */
  short?: string;
  description: string;
}

export type OptionSpecs = Readonly<Record<string, OptionSpec>>;

export type OptionValues = Record<string, string | boolean | string[] | undefined>;

export type Parsed =
  | { ok: true; values: OptionValues; positionals: string[] }
  | { ok: false; message: string };

function specOf(specs: OptionSpecs, token: string): [string, OptionSpec] | undefined {
  if (token.startsWith("--")) {
    const name = token.slice(2);
    const spec = Object.hasOwn(specs, name) ? specs[name] : undefined;
    return spec ? [name, spec] : undefined;
  }
  return Object.entries(specs).find(([, spec]) => spec.short && `-${spec.short}` === token);
}

export function parseArgs(argv: readonly string[], specs: OptionSpecs): Parsed {
  const values: OptionValues = {};
  const positionals: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? "";
    if (token === "--") {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (!token.startsWith("-") || token === "-") {
      positionals.push(token);
      continue;
    }
    const equals = token.startsWith("--") ? token.indexOf("=") : -1;
    const flag = equals === -1 ? token : token.slice(0, equals);
    const found = specOf(specs, flag);
    if (!found) return { ok: false, message: `Unknown option ${flag}.` };
    const [name, spec] = found;
    let value: string | boolean;
    if (spec.type === "boolean") {
      if (equals !== -1) return { ok: false, message: `${flag} takes no value.` };
      value = true;
    } else if (equals !== -1) {
      value = token.slice(equals + 1);
    } else {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) {
        return { ok: false, message: `${flag} needs a value.` };
      }
      value = next;
      index += 1;
    }
    if (spec.multiple) {
      const list = values[name];
      values[name] = [...(Array.isArray(list) ? list : []), String(value)];
    } else if (values[name] !== undefined) {
      return { ok: false, message: `${flag} is given twice.` };
    } else {
      values[name] = value;
    }
  }
  return { ok: true, values, positionals };
}

/** The lines of the help text for these options. */
export function optionHelp(specs: OptionSpecs): string[] {
  const labels = Object.entries(specs).map(([name, spec]) => {
    const short = spec.short ? `-${spec.short}, ` : "";
    return `${short}--${name}${spec.value ? ` ${spec.value}` : ""}`;
  });
  const width = Math.max(...labels.map((label) => label.length));
  return Object.values(specs).map(
    (spec, index) => `  ${(labels[index] ?? "").padEnd(width)}  ${spec.description}`,
  );
}
