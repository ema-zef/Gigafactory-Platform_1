-- STAGING ONLY. Prepared for review; execute only after separate approval.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.equipment
    ADD COLUMN container_volume NUMERIC NULL,
    ADD COLUMN inert_gas_vacuum NUMERIC NULL,
    ADD COLUMN foil_pre_tensioning NUMERIC NULL,
    ADD COLUMN deposition_rate NUMERIC NULL,
    ADD COLUMN chamber_length NUMERIC NULL,
    ADD COLUMN line_pressure NUMERIC NULL,
    ADD COLUMN roll_temperature NUMERIC NULL,
    ADD COLUMN working_pressure NUMERIC NULL,
    ADD COLUMN drying_temperature NUMERIC NULL,
    ADD COLUMN fixation_force NUMERIC NULL,
    ADD COLUMN placement_accuracy NUMERIC NULL,
    ADD COLUMN gravimetric_measurement NUMERIC NULL,
    ADD COLUMN wetting_time NUMERIC NULL,
    ADD COLUMN evacuation_pressure NUMERIC NULL,
    ADD COLUMN gassing_pressure NUMERIC NULL,
    ADD COLUMN c_rate NUMERIC NULL;

COMMIT;
