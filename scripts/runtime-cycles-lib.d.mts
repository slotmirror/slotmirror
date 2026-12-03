export interface CruiseReport {
  modules: Array<{
    source: string;
    dependencies: Array<{ resolved: string; dependencyTypes: string[] }>;
  }>;
}

export function runtimeComponents(report: CruiseReport): string[][];
export function unknownComponents(components: string[][], baseline: string[][]): string[][];
export function typeOnlyReExports(text: string, tsx?: boolean): string[];
