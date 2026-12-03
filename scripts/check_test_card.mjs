#!/usr/bin/env node
// skills@64f6ae5 (managed by skills/sync.sh, edit it there)
// check_test_card.mjs: a milestone's test card hands the owner only what no browser run can check.
// Card format and owner reasons: web-release references/test-plan.md, section 4.
//
// Usage:  node scripts/check_test_card.mjs <card.md>      the card before `gh issue create`
//         gh issue view <n> --json body -q .body | node scripts/check_test_card.mjs -
// Spec paths are resolved from the app root: the nearest folder with package.json, searched
// upwards from the current directory (up to the git root).
// Exit:   0 clean, 1 violations, 2 cannot run (no card given, file missing, unknown option)
//
// Rules:
//   1. The card links the agent run: a "**Agent run:**" line with a URL or a path.
//   2. Every checklist row (-, *, + or 1. followed by [ ] / [x]) says who ran it:
//      "(agent: <spec>)" or "(owner: <reason>)". The markers stay in English in any card language.
//   3. An agent row names a *.spec.* file under the app root that exists, and is ticked: a failing
//      spec is fixed before the card goes out, not handed to the owner. A row with an id
//      (**A2 · ...) needs a test titled with that id in its spec ("A2 · ..."), so the row and
//      the run's result line stay one thing.
//   4. An owner row gives a reason from OWNER_REASONS; anything else is a spec still to write.
//      At most one row is `taste` (the look at the screenshots), else taste hides missing specs.
//   5. No template placeholder is left (<url>, <sha>, <case>, <steps> ...).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const ME = "check_test_card";
const OWNER_REASONS = ["real-money", "real-signature", "real-account", "third-party", "decision", "taste"];
const stop = (msg) => { console.error(`${ME}: ${msg}`); process.exit(2); };

const args = process.argv.slice(2);
if (args.length !== 1) stop("usage: node scripts/check_test_card.mjs <card.md | ->");
const [card] = args;
if (card !== "-" && card.startsWith("-")) stop(`unknown option ${card}`);
let text;
if (card === "-") text = readFileSync(0, "utf8");
else {
  try { if (!statSync(card).isFile()) throw new Error(); } catch { stop(`${card}: file not found`); }
  text = readFileSync(card, "utf8");
}

let cwd = process.cwd();
try { cwd = realpathSync(cwd); } catch { /* keep */ }
let gitRoot = null;
try { gitRoot = resolve(execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()); } catch { /* not a git repo */ }
let root = cwd;
while (!existsSync(join(root, "package.json"))) {
  const up = dirname(root);
  if ((gitRoot && root === gitRoot) || up === root) { root = cwd; break; }
  root = up;
}
const isFile = (p) => { try { return statSync(p).isFile(); } catch { return false; } };

const errors = [];
const lines = text.split(/\r?\n/);
const PLACEHOLDER = /<(url|sha|case|reason|steps|what must show|what it asserts|link[^>]*|n|file|list|milestone|spec)>/i;
const ROW = /^\s*(?:[-*+]|\d+[.)])\s+\[( |x|X)\]\s+(.*)$/;
const WHO = /\((agent|owner):\s*([^)]*)\)/i;
let run = false, agent = 0, owner = 0, taste = 0, fence = false;
const SPEC = /\.spec\.[cm]?[jt]sx?$/;
// a URL, a Markdown link to one or to a path, ./ or ../ path, or a path with a file extension or a
// trailing slash (so `n/a` and `TBD` do not count)
const RUN_LINK = /^(https?:\/\/\S+|\[[^\]]*\]\((https?:\/\/|\.{0,2}\/)[^)]+\)|\.{1,2}\/\S+|[\w.-]+\/[\w./-]*(\.\w+|\/)(\s|$))/;

lines.forEach((line, i) => {
  const at = `line ${i + 1}`;
  if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return; }
  if (fence) return;
  if (PLACEHOLDER.test(line)) errors.push(`${at}: template placeholder ${line.match(PLACEHOLDER)[0]} left in the card`);
  const r = line.match(/\*\*Agent run:\*\*\s*(.*)$/i);
  if (r) {
    const v = r[1].split(/\s+\*\*/)[0].trim();
    if (RUN_LINK.test(v) && !PLACEHOLDER.test(v)) run = true;
  }
  const row = line.match(ROW);
  if (!row) return;
  const ticked = row[1] !== " ";
  const who = row[2].match(WHO);
  if (!who) { errors.push(`${at}: row says neither (agent: <spec file>) nor (owner: <reason>)`); return; }
  const kind = who[1].toLowerCase(), value = who[2].trim();
  if (kind === "agent") {
    agent++;
    const spec = value.split(/\s/)[0].replace(/:\d+(:\d+)?$/, "");
    const abs = resolve(root, spec), inside = !relative(root, abs).startsWith("..") && !relative(root, abs).startsWith(sep);
    if (!spec || !SPEC.test(spec)) errors.push(`${at}: agent row names no spec file (*.spec.ts): "${value}"`);
    else if (!inside) errors.push(`${at}: agent spec ${spec} is outside the app root ${root}`);
    else if (!isFile(abs)) errors.push(`${at}: agent spec ${spec} not found under ${root}`);
    else {
      const id = row[2].match(/^\*\*([A-Za-z]+\d+)(\s*[·:\-–—])/); // `**MP4 upload**` is no id
      if (id && id[2] !== " ·") errors.push(`${at}: row id "${id[1]}${id[2]}" needs the separator " · " ("${id[1]} · ..."), the one the test title uses`);
      else if (id) {
        // in a test or describe title, not in a comment or a skipped test
        // comment lines dropped, the rest joined (a formatter may wrap the title onto its own line);
        // no file-wide strip, which would read "/api/*" ... "**/api/**" in two route globs as one
        // block comment. test.fail passes on failure, so it does not count.
        const title = new RegExp(`\\b(test|it)(\\.(only|describe|serial|parallel))*\\(\\s*["'\`]${id[1]} ·`);
        const specLines = readFileSync(abs, "utf8").split(/\r?\n/).filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l));
        if (!title.test(specLines.join("\n"))) errors.push(`${at}: no test titled "${id[1]} · ..." in ${spec} (skipped tests and comments do not count); the row id is the test title prefix`);
      }
    }
    if (!ticked) errors.push(`${at}: agent row not ticked; fix the failing spec before the card goes out, do not hand it to the owner`);
  } else {
    owner++;
    const reason = value.split(/[\s,;]/)[0].toLowerCase();
    if (reason === "taste" && ++taste === 2) errors.push(`${at}: a second taste row; taste is one look at the screenshots, the rest are specs to write`);
    if (!OWNER_REASONS.includes(reason)) errors.push(`${at}: owner reason "${value}" is not one of ${OWNER_REASONS.join(", ")}; write a spec for it instead`);
  }
});

if (!run) errors.push(`no "**Agent run:** <link>" line with a URL or path (a URL, a Markdown link, ./path, or a path ending in a file extension or /): link the run the agent rows come from`);
if (agent + owner === 0) errors.push("no checklist rows (- [ ] / - [x])");
if (errors.length) {
  for (const e of errors) console.log(e);
  console.log(`\n${ME}: ${errors.length} violation(s)`);
  process.exit(1);
}
console.log(`${ME}: ok (${agent} agent rows, ${owner} owner rows)`);
