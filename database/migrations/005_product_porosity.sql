-- STAGING ONLY. Execute only after separate approval.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.product_configuration
    ADD COLUMN porosity NUMERIC NULL;

COMMIT;
