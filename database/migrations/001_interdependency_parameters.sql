
BEGIN;

ALTER TABLE public.equipment
    ADD COLUMN IF NOT EXISTS interdependency_parameters
    JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.product_configuration
    ADD COLUMN IF NOT EXISTS interdependency_parameters
    JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.production_configuration
    ADD COLUMN IF NOT EXISTS interdependency_parameters
    JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
DECLARE
    target_table TEXT;
    default_flags JSONB;
BEGIN
    FOREACH target_table IN ARRAY ARRAY[
        'equipment',
        'product_configuration',
        'production_configuration'
    ]
    LOOP
        SELECT COALESCE(
            jsonb_object_agg(column_name, TRUE),
            '{}'::jsonb
        )
        INTO default_flags
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = target_table
          AND column_name NOT IN (
              'id',
              'row_id',
              'seq',
              'owner_id',
              'created_at',
              'updated_at',
              'is_sota',
              'read_only',
              'sota_line_type',
              'interdependency_parameters',
              'productcode',
              'code',
              'plantcode',
              'submitted_by',
              'submitted_on',
              'created_by',
              'date_created',
              'technology_code',
              'technology_name',
              'plant_code',
              'process',
              'process_category'
          );

        EXECUTE format(
            'UPDATE public.%I
             SET interdependency_parameters =
                 $1 || interdependency_parameters',
            target_table
        )
        USING default_flags;
    END LOOP;
END
$$;

COMMIT;
