ALTER TABLE "Project"
  ADD COLUMN "claudeModel" TEXT,
  ADD COLUMN "codexModel" TEXT,
  ADD COLUMN "modelRevision" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "PipelineDefinition" ADD COLUMN "modelPolicy" JSONB;
ALTER TABLE "PipelineVersion" ADD COLUMN "modelRouting" JSONB;
ALTER TABLE "PipelineWorkRun"
  ADD COLUMN "modelSnapshot" JSONB,
  ADD COLUMN "modelOwnerModel" TEXT,
  ADD COLUMN "modelOwnerClient" TEXT CHECK ("modelOwnerClient" IN ('claude', 'codex'));
ALTER TABLE "PipelineRun"
  ADD COLUMN "modelSnapshot" JSONB,
  ADD COLUMN "modelOwnerModel" TEXT,
  ADD COLUMN "modelOwnerClient" TEXT CHECK ("modelOwnerClient" IN ('claude', 'codex')),
  ADD COLUMN "modelWorkRunId" TEXT REFERENCES "PipelineWorkRun"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
CREATE INDEX "PipelineRun_modelWorkRunId_idx" ON "PipelineRun"("modelWorkRunId");

CREATE TABLE "ModelCatalog" (
  "projectId" TEXT NOT NULL REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "host" TEXT NOT NULL,
  "client" TEXT NOT NULL CHECK ("client" IN ('claude', 'codex')),
  "models" TEXT[] NOT NULL, "aliases" JSONB,
  "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("projectId", "host", "client")
);

CREATE TABLE "ModelAttempt" (
  "id" TEXT PRIMARY KEY, "projectId" TEXT NOT NULL REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "requestId" TEXT NOT NULL, "tokenId" TEXT NOT NULL, "proofHash" TEXT NOT NULL,
  "session" TEXT NOT NULL, "host" TEXT NOT NULL, "ownerClient" TEXT NOT NULL CHECK ("ownerClient" IN ('claude','codex')),
  "ownerMode" TEXT NOT NULL CHECK ("ownerMode" IN ('foreground','resident')),
  "runKind" TEXT NOT NULL CHECK ("runKind" IN ('work','item')), "runId" TEXT NOT NULL, "entryId" TEXT NOT NULL,
  "slot" TEXT NOT NULL, "itemKey" TEXT, "actor" TEXT NOT NULL, "round" TEXT NOT NULL,
  "client" TEXT NOT NULL CHECK ("client" IN ('claude','codex')), "requestedModel" TEXT, "retryModel" TEXT, "observedModel" TEXT,
  "state" TEXT NOT NULL CHECK ("state" IN ('reserved','running','done','paused','uncertain','retry','failed')),
  "revision" INTEGER NOT NULL DEFAULT 0, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL, "endedAt" TIMESTAMP(3), "reason" TEXT,
  "parentId" TEXT REFERENCES "ModelAttempt"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ModelAttempt_projectId_requestId_key" ON "ModelAttempt"("projectId","requestId");
CREATE INDEX "ModelAttempt_projectId_runId_entryId_actor_round_idx" ON "ModelAttempt"("projectId","runId","entryId","actor","round");
CREATE INDEX "ModelAttempt_projectId_createdAt_id_idx" ON "ModelAttempt"("projectId","createdAt","id");
CREATE UNIQUE INDEX "model_attempt_live" ON "ModelAttempt"("projectId","runKind","runId","entryId","actor") WHERE "state" IN ('reserved','running','uncertain');
CREATE TABLE "ModelWriteReceipt" (
 "attemptId" TEXT NOT NULL REFERENCES "ModelAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "callId" TEXT NOT NULL, "inputHash" TEXT NOT NULL, "result" JSONB NOT NULL,
 PRIMARY KEY ("attemptId","callId")
);

CREATE TABLE "PipelineModelSlot" (
  "id" TEXT PRIMARY KEY,
  "pipelineId" TEXT NOT NULL REFERENCES "Pipeline"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "step" TEXT NOT NULL,
  "retiredAt" TIMESTAMP(3)
);
CREATE INDEX "PipelineModelSlot_pipelineId_idx" ON "PipelineModelSlot"("pipelineId");
