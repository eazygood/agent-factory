// A manager calls only its own entity's repository; another entity is reached through that
// entity's manager. A manager missing here owns no table and calls no repository.
const OWN_REPOSITORY_BY_MANAGER = {
  'apps/api/src/managers/repo-manager.ts': 'repo-(budget-)?repository\\.ts$',
  'apps/api/src/managers/ticket-manager.ts': 'ticket-repository\\.ts$',
  'apps/api/src/managers/run-manager.ts': 'run-(claim-|lease-)?repository\\.ts$',
  // Five parts of run-manager, split out to keep each file under the line limit.
  'apps/api/src/managers/run-manager-queue.ts': 'run-repository\\.ts$',
  'apps/api/src/managers/run-manager-usage.ts': 'run-usage-repository\\.ts$',
  'apps/api/src/managers/run-manager-commits.ts': 'run-pushed-commits-repository\\.ts$',
  'apps/api/src/managers/run-manager-budget.ts': 'run-budget-repository\\.ts$',
  'apps/api/src/managers/run-manager-session-count.ts': 'run-session-count-repository\\.ts$',
  'apps/api/src/managers/event-manager.ts': 'event-repository\\.ts$',
  'apps/api/src/managers/delivery-manager.ts': 'delivery-repository\\.ts$',
  'apps/api/src/managers/network-request-manager.ts': 'network-request-repository\\.ts$',
  'apps/api/src/managers/telegram-update-manager.ts': 'telegram-update-repository\\.ts$',
  'apps/api/src/managers/telegram-draft-manager.ts': 'telegram-draft-repository\\.ts$',
  'apps/api/src/managers/telegram-state-manager.ts': 'telegram-state-repository\\.ts$',
};

const managerRules = ({ ownRepository }) => ({
  'no-restricted-imports': [
    'error',
    {
      patterns: [
        {
          group: ['**/adapters/**'],
          allowImportNames: ['withTransaction'],
          message: 'Managers call repositories; only withTransaction comes from an adapter.',
        },
        {
          group: [
            '**/mediators/**',
            '**/routes/**',
            '**/cli/**',
            '**/worker/**',
            '**/telegram-bot/**',
          ],
          message: 'Managers never call upward.',
        },
        {
          regex: ownRepository ? `/repositories/(?!${ownRepository})` : '/repositories/',
          message:
            "A manager calls only its own entity's repository; another entity goes through its manager.",
        },
        {
          regex: '^(\\.{1,2}/)+index\\.ts$',
          message:
            'A manager imports its siblings by path; the managers barrel loads every manager and would loop back.',
        },
      ],
    },
  ],
});

const entryPointRules = {
  'no-restricted-imports': [
    'error',
    {
      patterns: [
        {
          group: ['**/repositories/**', '**/adapters/**', '**/mediators/**', '**/routes/**'],
          message: 'The CLIs, the worker and the Telegram bot call managers only.',
        },
      ],
    },
  ],
};

// Layer rules from docs/agent_docs/architecture.md §Layers: dependencies move downward only.
export const layerBoundaries = [
  {
    files: ['apps/api/src/cli/**/*.ts'],
    rules: entryPointRules,
  },
  {
    files: ['apps/api/src/worker/**/*.ts'],
    // The composition root wires the database and the agent, as app.ts does for the server.
    ignores: ['apps/api/src/worker/worker-runtime.ts'],
    rules: entryPointRules,
  },
  {
    files: ['apps/api/src/telegram-bot/**/*.ts'],
    // The composition root wires the database and the adapters, as worker-runtime.ts does.
    ignores: ['apps/api/src/telegram-bot/telegram-runtime.ts'],
    rules: entryPointRules,
  },
  {
    files: ['apps/api/src/routes/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/managers/**',
                '**/repositories/**',
                '**/adapters/**',
                '**/cli/**',
                '**/worker/**',
                '**/telegram-bot/**',
              ],
              message: 'Routes call mediators only.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/api/src/plugins/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/managers/**',
                '**/repositories/**',
                '**/cli/**',
                '**/worker/**',
                '**/telegram-bot/**',
                '**/routes/**',
              ],
              message:
                'Plugins wire infrastructure; they never reach managers, repositories or routes.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/api/src/mediators/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/repositories/**',
                '**/adapters/**',
                '**/cli/**',
                '**/worker/**',
                '**/telegram-bot/**',
                '**/routes/**',
              ],
              message: 'Mediators compose managers; they never reach lower or call upward.',
            },
            {
              group: ['./*-mediator.ts'],
              message:
                'A mediator never imports a sibling mediator; shared code belongs to a manager.',
            },
          ],
        },
      ],
    },
  },
  { files: ['apps/api/src/managers/**/*.ts'], rules: managerRules({ ownRepository: null }) },
  ...Object.entries(OWN_REPOSITORY_BY_MANAGER).map(([files, ownRepository]) => ({
    files: [files],
    rules: managerRules({ ownRepository }),
  })),
  {
    files: ['apps/api/src/repositories/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/managers/**',
                '**/mediators/**',
                '**/routes/**',
                '**/cli/**',
                '**/worker/**',
                '**/telegram-bot/**',
              ],
              message: 'Repositories never call upward.',
            },
            {
              group: [
                './*-repository.ts',
                '../*-repository.ts',
                './*-repository/**',
                '../*-repository/**',
              ],
              message: 'A repository serves one entity; composing two is a manager job.',
            },
          ],
        },
      ],
    },
  },
];
