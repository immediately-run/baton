export interface ConcurrencyAnswer {
  set: number;
  declared: number | null;
  start: number;
  paused: boolean;
}

export function runnerCachePath(): string;
export function validConcurrency(value: unknown): value is number;
export function serveConcurrency(dir: string, session: string, answer: (n?: number) => ConcurrencyAnswer,
  log: (line: string) => void): Promise<(() => void) | null>;
export function concurrencyCommand(dir: string, session: string | undefined, value: string | undefined,
  out: (line: string) => void, err: (line: string) => void): Promise<number>;
