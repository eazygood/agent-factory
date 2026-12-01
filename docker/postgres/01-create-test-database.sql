-- The integration suite migrates from scratch, so it gets its own database
-- rather than wiping the one a developer works against.
CREATE DATABASE agent_factory_test OWNER agent_factory;
