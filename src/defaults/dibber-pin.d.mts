export const DIBBER_CONFIG_PATH: '.dibber/config.json';
export const BATON_SETTINGS_PATH: '.baton/baton.json';
export const DIBBER_PACKAGE: '@immediately-run/dibber';
export function readDibberConfig(root: string, at?: string): Record<string, unknown> | null;
export function dibberPin(config: { dibber?: unknown } | null, settings: { dibber?: unknown }): string | null;
