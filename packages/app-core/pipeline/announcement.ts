import { createStepRegistry, type StepContract } from "./step-contract";

type ApprovedChange = {
  statement: string;
  source: string;
  approval: string;
  release: "preview";
};

export type AnnouncementInput = {
  changes: ApprovedChange[];
  audience: string;
  brandRevision: string;
  brandGuidance: string;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function field(value: unknown, limit: number): string | null {
  if (typeof value !== "string" || value.length > limit || value.includes("\0")) return null;
  return value.trim() || null;
}

function statementField(value: unknown): string | null {
  const text = field(value, 500);
  return text && !/[\r\n\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(text) ? text : null;
}

export function parseAnnouncementInput(value: unknown): AnnouncementInput | null {
  if (!record(value) || !Array.isArray(value.changes)
    || value.changes.length < 1 || value.changes.length > 12) return null;
  const audience = field(value.audience, 200);
  const brandRevision = field(value.brandRevision, 200);
  const brandGuidance = field(value.brandGuidance, 2000);
  if (!audience || !brandRevision || !brandGuidance) return null;

  const changes: ApprovedChange[] = [];
  for (const item of value.changes) {
    if (!record(item) || item.release !== "preview") return null;
    const statement = statementField(item.statement);
    const source = field(item.source, 1000);
    const approval = field(item.approval, 1000);
    if (!statement || !source || !approval) return null;
    changes.push({ statement, source, approval, release: item.release });
  }
  return { changes, audience, brandRevision, brandGuidance };
}

export function composeAnnouncement(input: AnnouncementInput): string {
  return input.changes.map((change, i) =>
    `[${i + 1}] Preview only (not released): supplied change “${change.statement}”`,
  ).join("\n");
}

const availabilityAssertions = [
  /\b(?:released|shipped|deployed|launched|rolled\s+out|in\s+production|production[-\s]+ready|generally\s+available)\b/iu,
  /\b(?:now|already|currently|officially)\s+(?:live|available)\b|\b(?:live|available)\s+(?:now|today|to\s+(?:everyone|users|customers|all))\b|\b(?:is|are|went)\s+live\b/iu,
  /(?:정식|공식)\s*(?:공개|출시|배포)|(?:출시|배포|릴리스|런칭|론칭)\s*(?:되었|됐|된|했|완료|함|하였|했습니다|되었습니다)/u,
  /(?:이미|현재|지금|오늘부터)\s*(?:누구나\s*|바로\s*)?(?:사용|이용|다운로드|접속|신청)\s*(?:이?\s*가능|할\s*수\s*있)|(?:운영|프로덕션)\s*(?:에|환경에)?\s*(?:반영|배포)/u,
];

export function isSupportedAnnouncement(input: AnnouncementInput, text: string): boolean {
  return text === composeAnnouncement(input)
    && input.changes.every(change => change.release === "preview"
      && !availabilityAssertions.some(pattern => pattern.test(change.statement.normalize("NFKC"))));
}

type Snapshot = { input: AnnouncementInput; text: string };
function snapshot(value: unknown): Snapshot | null {
  if (!record(value) || typeof value.text !== "string" || value.text.length > 10_000
    || value.text.includes("\0")) return null;
  const input = parseAnnouncementInput(value.input);
  return input ? { input, text: value.text } : null;
}

function validText(value: unknown): value is { text: string } {
  return record(value) && typeof value.text === "string" && field(value.text, 10_000) !== null;
}

function decision(
  value: unknown, state: Snapshot, positive: "pass" | "approve", negative: "changes" | "reject",
): boolean {
  if (!record(value) || !field(value.note, 2000)) return false;
  return value.choice === negative
    || (value.choice === positive && isSupportedAnnouncement(state.input, state.text));
}

function stage(type: string, capability: string, resumable: boolean, requiresDraft: boolean,
  validate: (result: unknown, state: Snapshot) => boolean): StepContract {
  function read(value: unknown) {
    const state = snapshot(value);
    return state && (!requiresDraft || !!state.text.trim()) ? state : null;
  }
  return {
    ref: { type, revision: 1 }, capabilities: [capability], resumable,
    acceptsInput: value => read(value) !== null,
    acceptsResult: (result, input) => {
      const state = read(input);
      return !!state && validate(result, state);
    },
  };
}

export const announcementRegistry = createStepRegistry([
  stage("announcement-draft", "compose-draft", false, false, result => validText(result)),
  stage("announcement-review", "record-review", true, true, (result, state) => decision(result, state, "pass", "changes")),
  stage("announcement-approve-export", "decide-export", true, true, (result, state) => decision(result, state, "approve", "reject")),
  stage("announcement-export-text", "download-text", false, true, (result, state) =>
    validText(result) && result.text === state.text && isSupportedAnnouncement(state.input, state.text)),
]);
