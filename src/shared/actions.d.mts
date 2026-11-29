/** The role a dashboard session authorizes with — its minting key's (R-BTN-155). Only an
 *  administrator's session exists until B-76 builds the owner's sign-in. */
export type SessionRole = 'administrator' | 'owner';

/** R-BTN-129's principals. */
export type Principal =
  | 'administrator' | 'owner' | 'member' | 'session' | 'runner' | 'check-runner' | 'probe' | 'sync' | 'mirror'
  | 'token' | 'webhook' | 'forge' | 'human' | 'public';

/** R-BTN-129's scopes: `instance` (this tenant), `repository` (one the key owns or is granted
 *  on — the entry's path names it as `{repository}`), `claim-holder`, `own`. */
export type Scope = 'instance' | 'repository' | 'claim-holder' | 'own';

/** R-BTN-129's effects (§12.2). A destructive action carries `confirm: true`. */
export type Effect = 'read' | 'write' | 'destructive';

/** One principal that may call an action, with its scope; `roles` only for `session`. */
export type Caller = { principal: Principal; scope: Scope; roles?: SessionRole[] };

/** A value a body field is matched against (`http.match`). */
export type MatchValue = string | number | boolean;

/** Where an action is served. `path` is a pattern whose `{param}` segments each take one path
 *  segment. `match` tells apart the actions of one route by body field: every named field must
 *  equal the value given, or one of the values of an array. */
export type ActionHttp = {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  match?: Record<string, MatchValue | MatchValue[]>;
};

/** A property of an action's input: a small JSON-schema-like subset, enough to draw a form. */
export type InputProperty = {
  type: 'string' | 'integer' | 'number' | 'boolean' | 'object' | 'array';
  description?: string;
  enum?: MatchValue[];
  /** The one value the field takes (a `confirm: true`, a `kind`). */
  const?: MatchValue;
  properties?: Record<string, InputProperty>;
  required?: string[];
  items?: InputProperty;
};

/** An action's input: the JSON body of a write, the query parameters of a read (each a string
 *  on the wire). Path parameters are `http.path`'s and are not repeated here. */
export type InputSchema = { type: 'object'; properties: Record<string, InputProperty>; required?: string[] };

/** R-BTN-129's `ui` (B-191): the §11.4 screens — ids of src/core/screens.ts — that draw the
 *  action as a control, and, where the dashboard calls it through a `/v1/ui/*` route of its own
 *  beside `http`, that route. `view` is set only on an entry a session may call. */
export type ActionUi = { view: string[]; route?: { method: ActionHttp['method']; path: string } };

/** One action (R-BTN-129): `{id, summary, callers, effect, input, http, ui?, delegated?}`. */
export type Action = {
  /** `^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$`, in R-BTN-127's nouns. */
  id: string;
  summary: string;
  effect: Effect;
  http: ActionHttp;
  callers: Caller[];
  input: InputSchema;
  ui?: ActionUi;
  /** Repository-scoped key route where an administrator has a separate instance route. */
  ownerHttp?: ActionHttp;
  /** Why a session write has no key equivalent. */
  sessionOnly?: string;
  /** R-BTN-186's mark for a delegated key — B-124's; unset here, never served to a session. */
  delegated?: boolean | 'own';
};

/** An action as `GET /v1/actions` answers it to a session: the entry, `callers` narrowed to the
 *  one that matched the caller, `delegated` left out. */
export type ListedAction = Omit<Action, 'delegated'>;

export const ACTION_ID: RegExp;

export const REPOSITORY_READERS: Caller[];
export const OWNER_READERS: Caller[];
export const ACTIONS: Action[];
