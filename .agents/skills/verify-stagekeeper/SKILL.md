---
name: verify-stagekeeper
description: Launch the Stagekeeper web app on this machine with demo data, sign in, drive its screens in a browser and keep before/after evidence for the pull request. Use when a change touches a screen (src/app, src/fsd) or when asked to run, start, screenshot or check the Stagekeeper app.
---

# Verify Stagekeeper

Read [`.claude/skills/verify-stagekeeper/SKILL.md`](../../../.claude/skills/verify-stagekeeper/SKILL.md)
and its `features/` folder, and follow them. They are the only copy of these steps; write
corrections there, not here.

In the Codex sandbox, run `npm run app:verify -- launch`, `doctor` and `cleanup` with network
access enabled, or outside the sandbox (the Codex section of that file).
