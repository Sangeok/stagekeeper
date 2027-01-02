CREATE TABLE "ProjectSpace" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "repositoryProjectId" TEXT,
    "creationRequestId" TEXT,
    CONSTRAINT "ProjectSpace_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "WorkflowInstance" ADD COLUMN "projectSpaceId" TEXT;
CREATE UNIQUE INDEX "ProjectSpace_repositoryProjectId_key" ON "ProjectSpace"("repositoryProjectId");
CREATE UNIQUE INDEX "ProjectSpace_ownerUserId_creationRequestId_key" ON "ProjectSpace"("ownerUserId","creationRequestId");
CREATE INDEX "ProjectSpace_ownerUserId_createdAt_id_idx" ON "ProjectSpace"("ownerUserId","createdAt","id");
CREATE INDEX "Project_ownerUserId_createdAt_id_idx" ON "Project"("ownerUserId","createdAt","id");
CREATE INDEX "WorkflowInstance_projectSpaceId_createdAt_id_idx" ON "WorkflowInstance"("projectSpaceId","createdAt","id");
ALTER TABLE "ProjectSpace" ADD CONSTRAINT "ProjectSpace_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
