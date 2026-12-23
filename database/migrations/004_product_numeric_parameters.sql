-- STAGING ONLY. Prepared for review; execute only after separate approval.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.product_configuration
    ADD COLUMN particle_size NUMERIC NULL,
    ADD COLUMN density NUMERIC NULL,
    ADD COLUMN slurry_viscosity NUMERIC NULL,
    ADD COLUMN residual_moisture NUMERIC NULL,
    ADD COLUMN friction_coefficient NUMERIC NULL,
    ADD COLUMN poissons_ratio NUMERIC NULL,
    ADD COLUMN sei_state NUMERIC NULL,
    ADD COLUMN cei_state NUMERIC NULL;

COMMIT;
