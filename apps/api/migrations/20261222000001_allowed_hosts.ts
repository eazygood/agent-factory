import type { Knex } from 'knex';

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('repos', (table) => {
    table.specificType('allowed_hosts', 'text[]').notNullable().defaultTo('{}');
  });
};

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('repos', (table) => {
    table.dropColumn('allowed_hosts');
  });
};
