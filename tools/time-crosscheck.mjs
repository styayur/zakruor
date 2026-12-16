#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { inspectCalendar } from "../dist/index.js";

const python = [".venv/Scripts/python.exe", ".venv/bin/python"].find(path => existsSync(path))
  ?? process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
const weekly = readFileSync("fixtures/ics/recurring.ics", "utf8");
const eastern = readFileSync("fixtures/time/eastern.ics", "utf8");
const samples = {
  weekly,
  reversed: weekly.replace("WE,FR", "FR,WE"),
  weekStart: weekly.replace("BYDAY=WE,FR", "INTERVAL=2;WKST=FR;BYDAY=WE,FR"),
  merged: readFileSync("fixtures/ics/rdate-exdate.ics", "utf8"),
  nominal: eastern,
  exact: eastern.replace("P1D", "PT24H"),
  inherited: eastern.replace("DURATION:P1D", "DTEND;TZID=Test/Eastern:20240310T090000"),
  inclusiveUntil: eastern.replace("COUNT=3", "UNTIL=20240310T130000Z"),
  fold: eastern.replace("20240309T090000", "20241103T013000").replace("COUNT=3", "UNTIL=20241103T053000Z"),
};
const result = spawnSync(python, ["tools/time_crosscheck.py"], {
  encoding: "utf8", input: JSON.stringify(Object.values(samples)), timeout: 15_000,
});
if (result.error) throw result.error;
assert.equal(result.status, 0, result.stderr);
const { icalendar, dateutil, schedules } = JSON.parse(result.stdout);
const names = Object.keys(samples);
for (const [index, name] of names.entries()) {
  const checked = inspectCalendar(samples[name]);
  assert.ok(checked.ok, JSON.stringify(checked.diagnostics));
  const recurrence = checked.events[0].recurrence;
  assert.ok(recurrence.expandable && !recurrence.truncated, recurrence.reason);
  assert.equal(recurrence.total, recurrence.instances.length);
  const actual = recurrence.instances.map(item => [item.start.value, item.end?.value]);
  assert.deepEqual(actual, schedules[index], name);
}
console.log(JSON.stringify({ icalendar, dateutil, matched: Object.fromEntries(names.map((name, i) => [name, schedules[i]])) }, null, 2));
