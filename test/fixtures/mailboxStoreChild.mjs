import { DatabaseSync } from 'node:sqlite';
import { openMailboxStore } from '../../mailboxes/store/store.mjs';

const [path, config, crash] = process.argv.slice(2);
const store = openMailboxStore(path, { ...JSON.parse(config), now: () => 100 });
if (crash) {
  const exec = DatabaseSync.prototype.exec;
  DatabaseSync.prototype.exec = function (sql) {
    if (crash === 'before' && sql === 'COMMIT') process.exit(71);
    const result = exec.call(this, sql);
    if (crash === 'after' && sql === 'COMMIT') process.exit(72);
    return result;
  };
}
process.send('ready');
process.once('message', (input) => {
  const receipt = store.append(input, () => true);
  store.close();
  process.send(receipt, () => process.disconnect());
});
