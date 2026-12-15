// S-BTN-305: the debugger's entries in the admin export and their dashboard home.
export const LEDGER = {
  conditions: [{ action: 'repo.needs-you', field: 'conditions', screen: 'repository/conditions' }],
  questions: [{ action: 'repo.needs-you', field: 'questions', screen: 'repository/conditions' }],
} as const;
