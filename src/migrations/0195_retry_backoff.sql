-- B-568: approximate the old sequence by its first step, second/first ratio, and maximum.
-- Decision events are left alone: replay must still respect the policy recorded at the time.
UPDATE repositories
SET retry = json_object(
  'backoff', json_object(
    'first_s', json_extract(retry, '$.backoff_ms[0]') / 1000.0,
    'factor', COALESCE(1.0 * json_extract(retry, '$.backoff_ms[1]') / json_extract(retry, '$.backoff_ms[0]'), 1),
    'cap_s', (SELECT MAX(value) FROM json_each(repositories.retry, '$.backoff_ms')) / 1000.0
  ),
  'max_failed', json_extract(retry, '$.max_failed')
)
WHERE json_array_length(retry, '$.backoff_ms') > 0;
