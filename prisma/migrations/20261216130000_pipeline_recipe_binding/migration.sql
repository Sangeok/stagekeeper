ALTER TABLE "PipelineVersion" ADD COLUMN "recipePins" JSONB;

CREATE TABLE "PipelineRecipeBinding" (
    "pipelineId" TEXT NOT NULL,
    "recipeId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "PipelineRecipeBinding_pkey" PRIMARY KEY ("pipelineId"),
    CONSTRAINT "PipelineRecipeBinding_pipelineId_fkey" FOREIGN KEY ("pipelineId") REFERENCES "Pipeline"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PipelineRecipeBinding_recipeId_revision_fkey" FOREIGN KEY ("recipeId", "revision") REFERENCES "SharedPipelineRecipe"("recipeId", "revision") ON DELETE RESTRICT ON UPDATE CASCADE
);
