## Summary

<!--
Write the title and this body in English. Put Korean you must quote in backticks. The
pr-language check reads both. For standard PR creation and body-only edits, use
npm run pr:preflight (see AGENTS.md). The existing gh --attach or browser path is used
when uploading local images or video; a local filename is not hosted evidence.
Say why first, then what changed. When the change can affect more than the files it
touches, name that reach in one line.
When a screen changes, say what each changed screen shows: the screen judge checks the
captured pictures against this section and the bug records and proposals linked below.
When you say what a screen shows after a click, add a scene in tests/screens.
-->

## Related

<!--
Link the bug records, proposals and issues this change belongs to.
"Fixes #N" in this body closes nothing: pull requests merge into dev, not the default
branch. "Fixes #N" in a commit message closes the issue when that commit is promoted to
main. Do not use it for [post-merge] or [gate] issues: AGENTS.md says when to close them.
-->

## Screens

<!--
When the change alters what a screen shows or how it behaves, put before and after
screenshots, or a short recording, here. Write `![before](./before.png)` in this section of
the body file and pass the same file with gh pr create --attach or gh pr edit --attach
(gh 2.99.0 or later); without that reference gh appends the file to the end of the body.
In the browser, drag the files into this box. Do not commit them. Capture fixture data only.
If a screen could not be captured, write "Not captured: <reason>".
If nothing on screen changes, write "No screen change: <reason>".
The pr-screens check needs one of these when src/fsd, src/app (outside src/app/api) or a scene in
tests/screens changes.
For such a change the screen-capture workflow comments with the screens that differ from the base;
attach the pictures from its artifact that show the change. The screen judge then comments whether
each of those screens shows what the Summary says.
When neither changes, you may delete this section. Keep Verification in every pull request.
-->

## Test changes

<!--
When this pull request removes or renames an existing test, deletes a test file, newly
skips an existing test, removes some assertions of a test, or makes a check accept more or
wait longer, write one line per test file:
- path/to/file.test.mjs: why the test had to change
The test-changes check lists those files and sets the commit status test-changes; while a
listed file has no line here, npm run pr -- complete does not merge. Write "None" otherwise.
-->

## Verification

<!--
Write the commands you ran and their results: pass, fail, skipped or not run.
Name the checks you did not run and why.
For a bug fix, say whether its test failed on an assertion before the fix.
-->
