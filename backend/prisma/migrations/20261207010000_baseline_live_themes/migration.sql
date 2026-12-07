INSERT INTO "theme_versions" ("id", "themeId", "version", "label", "snapshot", "createdAt")
SELECT gen_random_uuid()::text, t.id, 'baseline', 'Existing live theme',
       jsonb_build_object(
         'tokens', (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(t))
                    WHERE key IN ('primaryColor','secondaryColor','accentColor','canvasColor',
                      'surfaceColor','inkColor','fontHeading','fontBody','borderRadius','cardStyle','themeStyle','customCss')),
         'sections', COALESCE((SELECT jsonb_agg(to_jsonb(s) ORDER BY s."orderIndex")
                               FROM theme_sections s WHERE s."themeId" = t.id), '[]'::jsonb)),
       CURRENT_TIMESTAMP
FROM tenant_themes t
WHERE t."isLive" AND NOT EXISTS (SELECT 1 FROM theme_versions v WHERE v."themeId" = t.id);
