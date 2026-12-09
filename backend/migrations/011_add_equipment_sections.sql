INSERT INTO sections (id, code, name, active)
VALUES
    (gen_random_uuid(), '6', 'Heavy Equipment', TRUE),
    (gen_random_uuid(), '7', 'Supporting', TRUE)
ON CONFLICT (code) DO NOTHING;
