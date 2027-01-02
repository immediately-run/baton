import { stripVTControlCharacters } from 'node:util';
import { errorMessage, field, prNumber } from './rest';

// Exercise mutation-level host policy without invoking the resolver, and never send a real ID.
const READY_PROBE = 'mutation { __typename markPullRequestReadyForReview(input: {pullRequestId: ""}) @skip(if: true) { __typename } }';
const READY_MUTATION = 'mutation($id: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $id}) { pullRequest { id isDraft } } }';
export const readyRoute = (pull: string) => `${pull}/ccr/ready_for_review`;

/** gh's stored login is used only when there is no configured or explicit credential. Read
 * the HTTP envelope, not gh's exit status or stderr, which cannot distinguish a limited 403. */
export function githubReadyCli(cli: (args: string[]) => string, host: string, endpoint: string, fields: string[]): Response {
  let output: string;
  try {
    output = cli(['api', '--hostname', host, '--include', '-X', 'POST', endpoint, ...fields.flatMap((f) => ['-f', f])]);
  } catch (e) {
    const stdout = (e as { stdout?: unknown }).stdout;
    if (typeof stdout !== 'string') throw new Error('gh could not reach GitHub for draft readiness');
    output = stdout;
  }
  const [head, ...body] = output.split(/\r?\n\r?\n/);
  const [line, ...headers] = stripVTControlCharacters(head).trimStart().split(/\r?\n/);
  const status = Number(/^HTTP\/\S+ (\d{3})\b/.exec(line)?.[1]);
  if (!(status >= 200 && status <= 599)) throw new Error('gh returned no HTTP status for draft readiness');
  const parsed = new Headers();
  for (const header of headers) {
    const at = header.indexOf(':');
    if (at > 0) parsed.append(header.slice(0, at), header.slice(at + 1).trim());
  }
  return new Response(status === 204 || status === 205 || status === 304 ? null : body.join('\n\n'), { status, headers: parsed });
}

async function graphqlAnswer(res: Response): Promise<{ route: 'graphql'; data: unknown } | { route: 'rest' }> {
  if (res.ok) {
    const json: unknown = await res.json();
    if (field(json, 'errors') === undefined) return { route: 'graphql', data: field(json, 'data') };
    throw new Error('GitHub returned GraphQL errors for draft readiness');
  }
  if (res.status === 403 && !res.headers.has('retry-after') && res.headers.get('x-ratelimit-remaining') !== '0') {
    // Do not log the refusal or use any URL in it. It only advertises a fixed route.
    const message = await errorMessage(res);
    if (!/rate[ -]?limit/i.test(message) && /\bready_for_review\b/.test(message)) return { route: 'rest' };
  }
  throw new Error(`GitHub did not allow GraphQL draft readiness (HTTP ${res.status})`);
}

export function githubDraftReadiness(path: string, graphql: (query: string, id?: string) => Promise<Response>) {
  return {
    async probe(number?: number) {
      if (number !== undefined && !prNumber(number)) throw new Error('invalid PR number');
      const [owner, name] = path.split('/');
      const selection = number === undefined ? 'viewerPermission' : `pullRequest(number: ${number}) { viewerCanUpdate }`;
      const permission = await graphqlAnswer(await graphql(`query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${selection} } }`));
      if (permission.route === 'rest') return permission.route;
      const repo = field(permission.data, 'repository');
      const allowed = number === undefined
        ? ['WRITE', 'MAINTAIN', 'ADMIN'].some((role) => role === field(repo, 'viewerPermission'))
        : field(repo, 'pullRequest', 'viewerCanUpdate') === true;
      const answer = await graphqlAnswer(await graphql(READY_PROBE));
      if (answer.route === 'rest') return answer.route;
      if (!allowed) throw new Error('GitHub did not report permission to update pull requests');
      if (field(answer.data, '__typename') !== 'Mutation' || field(answer.data, 'markPullRequestReadyForReview') !== undefined) {
        throw new Error('GitHub did not confirm the no-op draft readiness mutation');
      }
      return answer.route;
    },
    async promote(id: string) {
      const answer = await graphqlAnswer(await graphql(READY_MUTATION, id));
      if (answer.route === 'graphql') {
        const updated = field(answer.data, 'markPullRequestReadyForReview', 'pullRequest');
        if (field(updated, 'id') !== id || field(updated, 'isDraft') !== false) throw new Error('GitHub did not confirm marking the draft ready');
      }
      return answer.route;
    },
  };
}
