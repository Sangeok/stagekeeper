CREATE TABLE "SharedPipelineRecipe" (
    "recipeId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL CHECK ("revision" > 0),
    "title" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "tags" TEXT[] NOT NULL,
    "slots" JSONB NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hiddenAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "SharedPipelineRecipe_pkey" PRIMARY KEY ("recipeId", "revision")
);

CREATE FUNCTION "guard_shared_pipeline_revision"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'A published pipeline recipe cannot be deleted';
    END IF;
    IF (to_jsonb(NEW) - 'hiddenAt' - 'revokedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'hiddenAt' - 'revokedAt')
        OR (OLD."revokedAt" IS NOT NULL AND NEW."revokedAt" IS DISTINCT FROM OLD."revokedAt") THEN
        RAISE EXCEPTION 'A published pipeline recipe revision cannot be changed';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "SharedPipelineRecipe_immutable"
BEFORE UPDATE OR DELETE ON "SharedPipelineRecipe"
FOR EACH ROW EXECUTE FUNCTION "guard_shared_pipeline_revision"();
