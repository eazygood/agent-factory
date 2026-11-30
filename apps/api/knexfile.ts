import { databaseConfig } from './src/adapters/postgres-adapter.ts';
import { loadConfig } from './src/config/index.ts';

export default databaseConfig({ config: loadConfig({ env: process.env }) });
