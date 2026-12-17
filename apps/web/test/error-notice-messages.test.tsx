import type { RepoList } from '@agent-factory/contracts';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { BoardScreen } from '../src/features/board/BoardScreen.tsx';
import { TimelineScreen } from '../src/features/timeline/TimelineScreen.tsx';
import { respondOk, respondWith, stubApi } from './fetch-stub.ts';
import { renderInRouter } from './render.tsx';

const TICKET_ID = 7;
const SERVER_REASON = 'The repo filter must be a number';
const INTERNAL_DETAIL = 'connect ECONNREFUSED 10.0.0.5:5432';

const REPOS: RepoList = {
  repos: [{ id: 1, githubId: 101, owner: 'demo', name: 'async-utils', status: 'connected' }],
};

const respondRefused = respondWith({
  status: 400,
  body: { error: { code: 'invalid_request', message: SERVER_REASON } },
});

const respondBroken = respondWith({
  status: 500,
  body: { error: { code: 'internal', message: INTERNAL_DETAIL } },
});

// A read has no button of its own that repeats the action, so its notice keeps Retry.
describe('the error notice of a screen that reads', () => {
  it('shows the reason the server gives for a refused board read, with Retry', async () => {
    stubApi({ 'GET /api/repos': respondOk({ body: REPOS }), 'GET /api/tickets': respondRefused });
    renderInRouter(<BoardScreen repoId={null} onSelectRepo={() => undefined} view="board" />);

    const notice = await screen.findByRole('alert');

    expect(notice).toHaveTextContent(SERVER_REASON);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  });

  it('shows the reason the server gives for a refused ticket read, with Retry', async () => {
    stubApi({ [`GET /api/tickets/${TICKET_ID}`]: respondRefused });
    renderInRouter(<TimelineScreen ticketId={TICKET_ID} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(SERVER_REASON);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  });

  it('keeps the text of any other server error off the screen', async () => {
    stubApi({ [`GET /api/tickets/${TICKET_ID}`]: respondBroken });
    renderInRouter(<TimelineScreen ticketId={TICKET_ID} />);

    const notice = await screen.findByRole('alert');

    expect(notice).toHaveTextContent('Something went wrong on our side. Try again.');
    expect(notice).not.toHaveTextContent('ECONNREFUSED');
  });
});
