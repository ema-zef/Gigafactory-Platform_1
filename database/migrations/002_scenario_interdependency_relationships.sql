-- Store manually defined interdependency relationships per scenario.
-- Preparation only: do not execute without separate authorization.

BEGIN;

ALTER TABLE public.scenario
    ADD COLUMN IF NOT EXISTS interdependency_relationships
    JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'scenario_interdependency_relationships_array_check'
          AND conrelid = 'public.scenario'::regclass
    ) THEN
        ALTER TABLE public.scenario
            ADD CONSTRAINT scenario_interdependency_relationships_array_check
            CHECK (jsonb_typeof(interdependency_relationships) = 'array');
    END IF;
END
$$;


COMMIT;