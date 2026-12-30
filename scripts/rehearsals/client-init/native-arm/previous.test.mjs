import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { fetchPrevious } from "../resolve-previous.mjs";

test("a shallow candidate checkout obtains the exact previous tree even after main advances", t => {
  const root=mkdtempSync(join(tmpdir(),"sk-previous-tree-"));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:3}));
  const origin=join(root,"source"), work=join(root,"smoke");
  const git=(dir,...args)=>execFileSync("git",args,{cwd:dir,stdio:["ignore","pipe","pipe"],encoding:"utf8"}).trim();
  git(root,"init","-q","-b","main",origin);
  for (const [key,value] of [["user.name","Fixture"],["user.email","fixture@example.invalid"],["commit.gpgsign","false"]]) git(origin,"config",key,value);
  writeFileSync(join(origin,"plugin.json"),"old");git(origin,"add",".");git(origin,"commit","-qm","old");
  const previous=git(origin,"rev-parse","HEAD");
  git(origin,"switch","-qc","candidate");writeFileSync(join(origin,"plugin.json"),"candidate");git(origin,"commit","-qam","candidate");
  git(origin,"switch","-q","main");writeFileSync(join(origin,"plugin.json"),"new-main");git(origin,"commit","-qam","new main");
  git(root,"clone","-q","--depth","1","--branch","candidate",pathToFileURL(origin).href,work);
  assert.throws(()=>git(work,"cat-file","-e",previous+"^{tree}"), /Command failed: git cat-file/);
  assert.equal(fetchPrevious(work,previous),previous);
  assert.ok(git(work,"archive","--format=tar",previous,"plugin.json").includes("old"));
  assert.equal(fetchPrevious(work,null),git(origin,"rev-parse","main"));
  assert.throws(()=>fetchPrevious(work,"0".repeat(40)), /Command failed: git fetch/);
  assert.throws(()=>fetchPrevious(work,"refs/heads/main"), /Invalid previous commit/);
});
