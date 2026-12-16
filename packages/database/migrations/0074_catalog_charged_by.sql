-- Catálogo: a base do preço deixa de ser enum (`unit`) e vira texto livre
-- (`chargedBy`) escrito pelo dono. Converte todas as cópias persistidas:
-- SESSION -> "por sessão", UNIT -> "por unidade", COURSE -> "por curso
-- completo", UNSPECIFIED/ausente -> "". A chave antiga é removida.

UPDATE assistant_catalog_versions AS v
SET entries = (
  SELECT COALESCE(
    jsonb_agg(
      (elem - 'unit')
      || jsonb_build_object(
        'chargedBy',
        CASE
          WHEN elem ? 'unit' THEN
            CASE elem ->> 'unit'
              WHEN 'SESSION' THEN 'por sessão'
              WHEN 'UNIT' THEN 'por unidade'
              WHEN 'COURSE' THEN 'por curso completo'
              ELSE ''
            END
          ELSE COALESCE(elem ->> 'chargedBy', '')
        END
      )
      ORDER BY ordinality
    ),
    '[]'::jsonb
  )
  FROM jsonb_array_elements(v.entries) WITH ORDINALITY AS t(elem, ordinality)
)
WHERE jsonb_typeof(v.entries) = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(v.entries) AS e
    WHERE e ? 'unit' OR NOT (e ? 'chargedBy')
  );

UPDATE assistant_drafts AS d
SET company_configuration = jsonb_set(
  d.company_configuration,
  '{catalogEntries}',
  (
    SELECT COALESCE(
      jsonb_agg(
        (elem - 'unit')
        || jsonb_build_object(
          'chargedBy',
          CASE
            WHEN elem ? 'unit' THEN
              CASE elem ->> 'unit'
                WHEN 'SESSION' THEN 'por sessão'
                WHEN 'UNIT' THEN 'por unidade'
                WHEN 'COURSE' THEN 'por curso completo'
                ELSE ''
              END
            ELSE COALESCE(elem ->> 'chargedBy', '')
          END
        )
        ORDER BY ordinality
      ),
      '[]'::jsonb
    )
    FROM jsonb_array_elements(d.company_configuration -> 'catalogEntries')
      WITH ORDINALITY AS t(elem, ordinality)
  )
)
WHERE d.company_configuration IS NOT NULL
  AND jsonb_typeof(d.company_configuration -> 'catalogEntries') = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(d.company_configuration -> 'catalogEntries') AS e
    WHERE e ? 'unit' OR NOT (e ? 'chargedBy')
  );

UPDATE assistant_profile_versions AS p
SET company_configuration = jsonb_set(
  p.company_configuration,
  '{catalogEntries}',
  (
    SELECT COALESCE(
      jsonb_agg(
        (elem - 'unit')
        || jsonb_build_object(
          'chargedBy',
          CASE
            WHEN elem ? 'unit' THEN
              CASE elem ->> 'unit'
                WHEN 'SESSION' THEN 'por sessão'
                WHEN 'UNIT' THEN 'por unidade'
                WHEN 'COURSE' THEN 'por curso completo'
                ELSE ''
              END
            ELSE COALESCE(elem ->> 'chargedBy', '')
          END
        )
        ORDER BY ordinality
      ),
      '[]'::jsonb
    )
    FROM jsonb_array_elements(p.company_configuration -> 'catalogEntries')
      WITH ORDINALITY AS t(elem, ordinality)
  )
)
WHERE p.company_configuration IS NOT NULL
  AND jsonb_typeof(p.company_configuration -> 'catalogEntries') = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(p.company_configuration -> 'catalogEntries') AS e
    WHERE e ? 'unit' OR NOT (e ? 'chargedBy')
  );

UPDATE assistant_configurator_sessions AS s
SET session = jsonb_set(
  s.session,
  '{configuration,proposedCatalogEntries}',
  (
    SELECT COALESCE(
      jsonb_agg(
        (elem - 'unit')
        || jsonb_build_object(
          'chargedBy',
          CASE
            WHEN elem ? 'unit' THEN
              CASE elem ->> 'unit'
                WHEN 'SESSION' THEN 'por sessão'
                WHEN 'UNIT' THEN 'por unidade'
                WHEN 'COURSE' THEN 'por curso completo'
                ELSE ''
              END
            ELSE COALESCE(elem ->> 'chargedBy', '')
          END
        )
        ORDER BY ordinality
      ),
      '[]'::jsonb
    )
    FROM jsonb_array_elements(s.session -> 'configuration' -> 'proposedCatalogEntries')
      WITH ORDINALITY AS t(elem, ordinality)
  )
)
WHERE s.session IS NOT NULL
  AND jsonb_typeof(s.session -> 'configuration' -> 'proposedCatalogEntries') = 'array'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(s.session -> 'configuration' -> 'proposedCatalogEntries') AS e
    WHERE e ? 'unit' OR NOT (e ? 'chargedBy')
  );
