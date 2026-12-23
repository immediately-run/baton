import { useState, type FormEvent } from 'react';
import { LOCAL_ID, REPOSITORY_ID, TICKET_ID } from '../../core/validate';
import type { RepoRow } from '../lib/types';
import { RepositoryRefusal } from './Refusal';
import { navigate, pathOrNull } from './router';

export function TicketJump({ repository, repositories }: { repository?: string; repositories: readonly RepoRow[] }) {
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState<'id' | 'scope' | 'repository' | null>(null);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const id = value.trim();
    const qualified = TICKET_ID.exec(id);
    const scope = qualified?.[1] ?? repository;
    const ticket = qualified?.[2] ?? id;
    if (!qualified && !LOCAL_ID.test(id)) return setProblem('id');
    if (!scope) return setProblem('scope');
    if (!REPOSITORY_ID.test(scope) || !repositories.some((row) => row.id === scope)) return setProblem('repository');
    const to = pathOrNull('repository/tickets/{ticket}', { repository: scope, ticket });
    if (!to) return setProblem('repository');
    setProblem(null);
    setValue('');
    navigate(to);
  }

  return (
    <div className="jump">
      <form className="jump-form" aria-label="Jump to ticket" onSubmit={submit}>
        <input className="input" aria-label="Ticket ID" placeholder={repository ? 'Ticket ID' : 'repository:ID'}
          value={value} aria-invalid={problem !== null} aria-describedby={problem ? 'jump-problem' : undefined}
          onChange={(e) => { setValue(e.target.value); setProblem(null); }} />
        <button type="submit" className="btn">Go to ticket</button>
      </form>
      {problem ? <div id="jump-problem" className="jump-problem">
        {problem === 'repository' ? <RepositoryRefusal heading="h2" /> : (
          <span role="alert">{problem === 'scope' ? 'Select a repository or enter repository:ID.' : 'Enter a ticket ID or repository:ID.'}</span>
        )}
      </div> : null}
    </div>
  );
}
