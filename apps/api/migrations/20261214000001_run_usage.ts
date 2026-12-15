import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
const BILLING_MODES = ['api_key', 'subscription'];
const BILLING_LENGTH = 16;
const COST_PRECISION = 12;
const COST_SCALE = 6;
const USAGE_COLUMNS = [
  'input_tokens',
  'output_tokens',
  'cache_write_5m_tokens',
  'cache_write_1h_tokens',
  'cache_read_tokens',
  'model_calls',
  'unknown_calls',
  'models',
  'cost_usd',
  'billing',
  'agent_started_at',
  'usage_updated_at',
  'usage_final_at',
];

// All nullable: a run that never reached the agent has none, and the counters stay null until
// the first usage write. `subscription` stays allowed though nothing writes it, so the mode
// can return without a migration.
export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('runs', (table) => {
    table.bigInteger('input_tokens').nullable();
    table.bigInteger('output_tokens').nullable();
    table.bigInteger('cache_write_5m_tokens').nullable();
    table.bigInteger('cache_write_1h_tokens').nullable();
    table.bigInteger('cache_read_tokens').nullable();
    table.integer('model_calls').nullable();
    table.integer('unknown_calls').nullable();
    table.specificType('models', 'text[]').nullable();
    table.decimal('cost_usd', COST_PRECISION, COST_SCALE).nullable();
    table.string('billing', BILLING_LENGTH).nullable().checkIn(BILLING_MODES);
    table.timestamp('agent_started_at', { useTz: true }).nullable();
    table.timestamp('usage_updated_at', { useTz: true }).nullable();
    table.timestamp('usage_final_at', { useTz: true }).nullable();
  });
};

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('runs', (table) => {
    table.dropColumns(...USAGE_COLUMNS);
  });
};
