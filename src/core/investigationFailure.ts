// S-BTN-289. The private observer can select a reason, never supply operator text.
import { BatonError } from './http';

export class InvestigationFailure extends BatonError {
  constructor(reason: string | null, seconds: string | null, remaining: string | null, grouped: boolean) {
    const budget = reason === 'daily' || reason === 'rolling';
    const wait = seconds && /^(?:[1-9]|[1-5][0-9]|60)$/.test(seconds) ? Number(seconds) : null;
    const calls = grouped ? 'two calls' : 'one call';
    const left = remaining === '0' || (grouped && remaining === '1') ? ` (${remaining} remaining)` : '';
    const messages = {
      cooldown: wait ? `Another investigation was requested for this warning. Try again in ${wait} second${wait === 1 ? '' : 's'}.`
        : 'Only one manual investigation per warning is allowed each minute.',
      daily: `This investigation needs ${calls}. The daily budget is too low${left}. It resets at 00:00 UTC.`,
      rolling: `This investigation needs ${calls}. The rolling inference budget is too low${left}. Check the observer budget before trying again.`,
      disabled: 'Inference is disabled or its enrollment has expired. Check the private observer settings.',
      evidence: 'The observer could not use this evidence. Refresh the course and check observer compatibility if this persists.',
      unsupported: 'No investigation applies to this evidence. Review the recorded facts.',
      provider: 'The observer could not complete a model request. Check provider access and availability before retrying.',
      'no-answer': 'The observer could not produce a supported assessment. Review the recorded evidence before spending another call.',
      unknown: 'The private observer returned no assessment or specific reason. Check the observer version and availability.',
    };
    const key = reason && Object.hasOwn(messages, reason) ? reason as keyof typeof messages : 'unknown';
    super(budget ? 'quota' : key === 'cooldown' ? 'rate-limited' : 'unavailable', messages[key],
      { reason: key, ...(key === 'cooldown' && wait ? { retry_after_s: wait } : {}) });
  }
}
