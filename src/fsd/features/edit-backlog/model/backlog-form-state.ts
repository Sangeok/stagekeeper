export type BacklogFormState = { status: "idle" } | { status: "saved" } | { status: "error"; error: string };

export const IDLE: BacklogFormState = { status: "idle" };

export type BacklogFormAction = (prev: BacklogFormState, form: FormData) => Promise<BacklogFormState>;
export type RemoveBacklogAction = (key: string) => Promise<BacklogFormState>;

export const SOURCE_HELP = "Say what you want and why. The agents find the code.";
