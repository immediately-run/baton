import { DurableObject } from 'cloudflare:workers';
import { service } from './responses.mjs';

// Only the observer owns this database. Use one fixed object for all reservations.
export class Journal extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    const db = {
      exec: query => sql.exec(query),
      prepare: query => ({
        all: (...args) => sql.exec(query, ...args).toArray(),
        get: (...args) => sql.exec(query, ...args).toArray()[0],
        run: (...args) => {
          sql.exec(query, ...args);
          return { changes: sql.exec('SELECT changes() AS n').one().n };
        },
      }),
    };
    this.handle = service(db, env);
  }

  fetch(request) { return this.handle(request); }
}

export default {
  fetch(request, env) {
    return env.JOURNAL.getByName('recovery').fetch(request);
  },
};
