INSERT INTO "SharedPipelineRecipe" ("recipeId", "revision", "title", "purpose", "tags", "slots") VALUES
  ('implementation-quality-checks', 1, 'Implementation quality checks',
   'Review an existing implementation against its plan, then run QA. This does not accept the work.',
   ARRAY['development', 'quality'],
   '[{"use":"step","slot":"impl-verify","contract":{"type":"development","revision":1}},{"use":"step","slot":"qa","contract":{"type":"development","revision":1}}]'::jsonb),
  ('review-and-accept-implementation', 1, 'Review and accept implementation',
   'Use the published quality checks on existing work and ask the owner before acceptance.',
   ARRAY['development', 'approval'],
   '[{"use":"include","recipe":{"id":"implementation-quality-checks","revision":1}},{"use":"step","slot":"accept","contract":{"type":"development","revision":1},"approvalBefore":true}]'::jsonb);
