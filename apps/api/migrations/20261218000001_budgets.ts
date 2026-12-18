import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
const MONEY_PRECISION = 12;
const MONEY_SCALE = 6;
const BUDGET_LIMITS = ['run_cap', 'repo_budget'];
const REPO_COLUMNS = [
  'run_cap_usd',
  'monthly_budget_usd',
  'budget_month',
  'budget_spent_usd',
  'budget_reserved_usd',
];
const RUN_COLUMNS = [
  'run_cap_usd',
  'budget_charged_usd',
  'budget_reserved_usd',
  'budget_reserved_month',
  'budget_limited_by',
];

// A null cap or budget means the code's default, so a repo that never sets one follows the
// default if it changes. The month is text, not a date: pg turns a date into a JS Date in local
// time, and the month is only ever compared. The new counters are not null with defaults, so
// existing rows need no backfill: every repo starts with nothing spent, and every run with
// nothing charged and no open reservation.
export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('repos', (table) => {
    table.decimal('run_cap_usd', MONEY_PRECISION, MONEY_SCALE).nullable();
    table.decimal('monthly_budget_usd', MONEY_PRECISION, MONEY_SCALE).nullable();
    table.specificType('budget_month', 'char(7)').nullable();
    table.decimal('budget_spent_usd', MONEY_PRECISION, MONEY_SCALE).notNullable().defaultTo(0);
    table.decimal('budget_reserved_usd', MONEY_PRECISION, MONEY_SCALE).notNullable().defaultTo(0);
  });
  await knex.schema.alterTable('runs', (table) => {
    table.decimal('run_cap_usd', MONEY_PRECISION, MONEY_SCALE).nullable();
    table.decimal('budget_charged_usd', MONEY_PRECISION, MONEY_SCALE).notNullable().defaultTo(0);
    table.decimal('budget_reserved_usd', MONEY_PRECISION, MONEY_SCALE).nullable();
    table.specificType('budget_reserved_month', 'char(7)').nullable();
    table.text('budget_limited_by').nullable();
  });

  const limits = BUDGET_LIMITS.map((limit) => `'${limit}'`).join(', ');

  // Postgres cannot bind parameters in DDL, so the checks are inlined; they are the literals
  // above, never input. A null passes a check, which is how an unset cap stays allowed.
  await knex.raw(`ALTER TABLE repos
    ADD CONSTRAINT repos_run_cap_usd_positive CHECK (run_cap_usd > 0),
    ADD CONSTRAINT repos_monthly_budget_usd_positive CHECK (monthly_budget_usd > 0),
    ADD CONSTRAINT repos_budget_spent_usd_not_negative CHECK (budget_spent_usd >= 0),
    ADD CONSTRAINT repos_budget_reserved_usd_not_negative CHECK (budget_reserved_usd >= 0)`);
  await knex.raw(`ALTER TABLE runs
    ADD CONSTRAINT runs_run_cap_usd_positive CHECK (run_cap_usd > 0),
    ADD CONSTRAINT runs_budget_charged_usd_not_negative CHECK (budget_charged_usd >= 0),
    ADD CONSTRAINT runs_budget_reserved_usd_not_negative CHECK (budget_reserved_usd >= 0),
    ADD CONSTRAINT runs_budget_limited_by_check CHECK (budget_limited_by IN (${limits})),
    ADD CONSTRAINT runs_budget_reservation_complete CHECK (
      (budget_reserved_usd IS NULL) = (budget_reserved_month IS NULL)
      AND (budget_reserved_usd IS NULL) = (budget_limited_by IS NULL))`);
};

// Dropping a column drops every check that names it, so the constraints need no step of their own.
export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('runs', (table) => {
    table.dropColumns(...RUN_COLUMNS);
  });
  await knex.schema.alterTable('repos', (table) => {
    table.dropColumns(...REPO_COLUMNS);
  });
};
