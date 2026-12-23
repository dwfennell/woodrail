// Feature audit (docs/agents/reports/2026-12-10-feature-audit.md): reads balance logs run with
// BALANCE=1 BALANCE_JSON=1 BALANCE_MINUTES=300 npx vitest run --silent=false src/play/balance.test.ts > <log>
// and prints, per seed, coins in hand and earned at set minutes, the first City and City ★, the best town level at
// the end, the minutes with under 100 coins in hand, and how many blueprints were learned.
//   node tools/audit/balance-curve.mjs <log>...
import { readFileSync } from "node:fs";
const AT = [30, 60, 120, 180, 240, 300];
console.log(`seed | ${AT.map((m) => `coins@${m}`).join(" | ")} | earned@300 | city | city★ | best level@end | min <100 coins (20-300) | learned@end`);
for (const file of process.argv.slice(2)) {
  const line = readFileSync(file, "utf8").split("\n").find((l) => l.startsWith("BALANCE_JSON "));
  if (!line) { console.log(`${file} | no BALANCE_JSON`); continue; }
  const j = JSON.parse(line.slice("BALANCE_JSON ".length));
  const row = (m) => j.rows.find((r) => r.minute === m) ?? j.rows.at(-1);
  const poor = j.rows.filter((r) => r.minute >= 20 && r.coins < 100).length;
  const last = j.rows.at(-1);
  console.log([file.replace(/.*\//, ""), ...AT.map((m) => row(m).coins), last.earned, j.firsts["level 3"] ?? "-", j.firsts["level 4"] ?? "-", Math.max(...last.levels), poor, last.blueprints].join(" | "));
}
