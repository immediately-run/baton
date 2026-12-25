// Both ends use fixed labels. Never forward provider messages, request ids or arbitrary headers.
const fields = ['input', 'instructions', 'model', 'text', 'text.format', 'text.format.type',
  'text.format.schema', 'max_output_tokens', 'service_tier', 'tools', 'tool_choice', 'store'];
const codes = ['invalid_json_schema', 'unsupported_parameter', 'unsupported_value', 'invalid_value',
  'invalid_type', 'missing_required_parameter', 'model_not_found', 'invalid_project', 'invalid_api_key',
  'insufficient_quota', 'rate_limit_exceeded', 'invalid_request_error'];

export function probeErrorHeaders(status, error) {
  const headers = new Headers({ 'X-Provider-Status': String(status) });
  if (fields.includes(error?.param)) headers.set('X-Provider-Field', error.param);
  if (codes.includes(error?.code)) headers.set('X-Provider-Code', error.code);
  return headers;
}

export function checkProbe(response) {
  const status = response.headers.get('X-Provider-Status');
  if (response.status === 502 && ['400', '401', '403', '404', '429'].includes(status)) {
    const field = response.headers.get('X-Provider-Field');
    const code = response.headers.get('X-Provider-Code');
    const details = [`HTTP ${status}`];
    if (fields.includes(field)) details.push(`field ${field}`);
    if (codes.includes(code)) details.push(code);
    throw new Error(`OpenAI refused the synthetic request (${details.join(', ')})`);
  }
  if (response.status !== 204) throw new Error(`Private probe failed (HTTP ${response.status})`);
}
