CREATE TABLE IF NOT EXISTS equipment_failure_catalog (
    id UUID PRIMARY KEY,
    equipment_id UUID NOT NULL REFERENCES equipment(id),
    failure_description TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT FALSE,
    review_status VARCHAR(20) NOT NULL DEFAULT 'pending',
    source VARCHAR(30) NOT NULL DEFAULT 'import',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE ewo_requests
    ADD COLUMN IF NOT EXISTS failure_catalog_id UUID REFERENCES equipment_failure_catalog(id);

ALTER TABLE ewo_requests
    ADD COLUMN IF NOT EXISTS failure_description TEXT;

DO $$
BEGIN
    IF to_regclass('public.equipment_task_catalog') IS NOT NULL THEN
        INSERT INTO equipment_failure_catalog (
            id,
            equipment_id,
            failure_description,
            active,
            review_status,
            source,
            created_at
        )
        SELECT
            id,
            equipment_id,
            task_list,
            active,
            review_status,
            source,
            created_at
        FROM equipment_task_catalog
        ON CONFLICT (id) DO NOTHING;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'ewo_requests'
          AND column_name = 'task_list'
    ) THEN
        UPDATE ewo_requests
        SET failure_description = task_list
        WHERE failure_description IS NULL;

        ALTER TABLE ewo_requests DROP COLUMN task_list;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'ewo_requests'
          AND column_name = 'task_catalog_id'
    ) THEN
        UPDATE ewo_requests
        SET failure_catalog_id = task_catalog_id
        WHERE failure_catalog_id IS NULL;

        ALTER TABLE ewo_requests DROP COLUMN task_catalog_id;
    END IF;

    IF to_regclass('public.equipment_task_catalog') IS NOT NULL THEN
        DROP TABLE equipment_task_catalog;
    END IF;
END $$;

ALTER TABLE ewo_requests
    ALTER COLUMN failure_description SET NOT NULL;
