## Summary

## Screens

<!--
When the change alters what a screen shows or how it behaves, put before and after
screenshots, or a short recording, here. Write `![before](./before.png)` in this section of
the body file and pass the same file with gh pr create --attach or gh pr edit --attach
(gh 2.99.0 or later); without that reference gh appends the file to the end of the body.
In the browser, drag the files into this box. Do not commit them. Capture fixture data only.
If a screen could not be captured, write "Not captured: <reason>".
If nothing on screen changes, write "No screen change: <reason>".
The pr-screens check needs one of these when src/fsd or src/app (outside src/app/api) changes.
-->

## 테스트 변경

<!--
When this pull request removes or renames an existing test, deletes a test file, newly
skips an existing test, or removes some assertions of a test, write one line per test file:
- path/to/file.test.mjs: why the test had to change
The test-changes check lists those files and sets the commit status test-changes; while a
listed file has no line here, npm run pr -- complete does not merge. Write "없음" otherwise.
-->

## Verification

<!--
Write the commands you ran and their results: pass, fail, skipped or not run.
Name the checks you did not run and why.
For a bug fix, say whether its test failed on an assertion before the fix.
-->
