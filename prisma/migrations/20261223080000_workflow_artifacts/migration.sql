-- CreateTable
CREATE TABLE "WorkflowWorkspace" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,

    CONSTRAINT "WorkflowWorkspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowInstance" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "recipe" TEXT NOT NULL,
    "recipeRevision" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "phase" TEXT NOT NULL,
    "artifactVersion" INTEGER NOT NULL,
    "reviewVersion" INTEGER,
    "decisionVersion" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowInstance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowArtifact" (
    "runId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "input" JSONB NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "WorkflowArtifact_pkey" PRIMARY KEY ("runId","revision")
);

-- CreateTable
CREATE TABLE "WorkflowEntry" (
    "runId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "artifactVersion" INTEGER NOT NULL,
    "contract" TEXT NOT NULL,
    "contractRevision" INTEGER NOT NULL,
    "actor" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "choice" TEXT NOT NULL,
    "note" TEXT,
    "basedOnVersion" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowEntry_pkey" PRIMARY KEY ("runId","version")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowWorkspace_ownerUserId_key" ON "WorkflowWorkspace"("ownerUserId");

-- CreateIndex
CREATE INDEX "WorkflowInstance_workspaceId_recipe_createdAt_idx" ON "WorkflowInstance"("workspaceId", "recipe", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowInstance_workspaceId_requestId_key" ON "WorkflowInstance"("workspaceId", "requestId");

-- CreateIndex
CREATE INDEX "WorkflowEntry_runId_artifactVersion_idx" ON "WorkflowEntry"("runId", "artifactVersion");

-- AddForeignKey
ALTER TABLE "WorkflowWorkspace" ADD CONSTRAINT "WorkflowWorkspace_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowInstance" ADD CONSTRAINT "WorkflowInstance_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "WorkflowWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowArtifact" ADD CONSTRAINT "WorkflowArtifact_runId_fkey" FOREIGN KEY ("runId") REFERENCES "WorkflowInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowEntry" ADD CONSTRAINT "WorkflowEntry_runId_artifactVersion_fkey" FOREIGN KEY ("runId", "artifactVersion") REFERENCES "WorkflowArtifact"("runId", "revision") ON DELETE CASCADE ON UPDATE CASCADE;
