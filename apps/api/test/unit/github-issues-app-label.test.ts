import { describe, expect, it } from 'vitest';

import {
  HTTP_OK,
  HTTP_SERVICE_UNAVAILABLE,
  HTTP_UNPROCESSABLE,
  INSTALLATION_TOKEN,
  ISSUE_NUMBER,
  REPO,
  setupGithubIssuesApp as setup,
  setupGithubIssuesAppWithFetch as setupWithFetch,
} from '../support/github-issues-setup.ts';

const LABEL = 'factory';
const LABELS_ROUTE = `POST /repos/acme/widgets/issues/${ISSUE_NUMBER}/labels`;
const labelInput = { token: INSTALLATION_TOKEN, repo: REPO, number: ISSUE_NUMBER, label: LABEL };

describe('createGithubIssuesApp.addLabel', () => {
  it('posts the label with the installation token', async () => {
    const { app, calls } = setup({
      replies: { [LABELS_ROUTE]: { status: HTTP_OK, body: [{ name: LABEL }] } },
    });

    const outcome = await app.addLabel(labelInput);

    expect(outcome).toEqual({ outcome: 'done' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({ labels: [LABEL] });
    expect(calls[0]?.headers.Authorization).toBe(`Bearer ${INSTALLATION_TOKEN}`);
  });

  it('answers done for a 200 whose body is unreadable, since the status says it was written', async () => {
    const { app } = setup({ replies: { [LABELS_ROUTE]: { status: HTTP_OK, text: 'not json' } } });

    await expect(app.addLabel(labelInput)).resolves.toEqual({ outcome: 'done' });
  });

  it('answers refused for a 422 and unknown for a 503', async () => {
    const refusing = setup({ replies: { [LABELS_ROUTE]: { status: HTTP_UNPROCESSABLE } } });
    const failing = setup({ replies: { [LABELS_ROUTE]: { status: HTTP_SERVICE_UNAVAILABLE } } });

    await expect(refusing.app.addLabel(labelInput)).resolves.toEqual({ outcome: 'refused' });
    await expect(failing.app.addLabel(labelInput)).resolves.toEqual({ outcome: 'unknown' });
  });

  it('answers unknown for a network error', async () => {
    const app = setupWithFetch({ fetch: () => Promise.reject(new TypeError('fetch failed')) });

    await expect(app.addLabel(labelInput)).resolves.toEqual({ outcome: 'unknown' });
  });
});
