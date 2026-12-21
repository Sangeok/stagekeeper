BEGIN;

CREATE TABLE "PipelineAcceptanceLink" (
    "reportId" TEXT NOT NULL,
    "pipelineRunId" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PipelineAcceptanceLink_pkey" PRIMARY KEY ("reportId"),
    CONSTRAINT "PipelineAcceptanceLink_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PipelineAcceptanceLink_pipelineRunId_fkey" FOREIGN KEY ("pipelineRunId") REFERENCES "PipelineRun"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "PipelineAcceptanceLink_pipelineRunId_idx" ON "PipelineAcceptanceLink"("pipelineRunId");

COMMIT;
