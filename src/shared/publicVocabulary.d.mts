export interface Concept {
  term: string;
  plural: string;
  core: string[];
  labels: string[];
  meaning: string;
  syntax: string[];
  displayOnly: string | null;
}
export const vocabulary: Concept[];
export function definitionOf(term: unknown): Concept | undefined;
