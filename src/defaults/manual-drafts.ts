import type { Output } from '../core/validate';

export const MANUAL_DRAFT_SCHEMA = 'std:forge.change@1';

export interface ManualDraft {
  url: string;
  head: string;
}

export function recordedManualDrafts(outputs: Output[] = []): ManualDraft[] {
  return outputs.flatMap((o) => {
    if (o.schema !== MANUAL_DRAFT_SCHEMA || !/^manual-draft-\d+$/.test(o.name) || !('value' in o)) return [];
    const value = o.value as { url?: unknown; head_sha?: unknown; state?: unknown } | null;
    return value?.state === 'draft' && typeof value.url === 'string' && typeof value.head_sha === 'string'
      ? [{ url: value.url, head: value.head_sha }] : [];
  });
}
