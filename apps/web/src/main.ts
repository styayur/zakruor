import {
  inspectCalendar,
  convertCalendar,
  importDiscoveryBundle,
  restoreOriginal,
  VERSION,
  type ConvertResult,
  type Diagnostic,
  type ImportResult,
  type InspectionResult,
  type RecurrenceView,
  type EventView,
} from "zakruor";
import { SAMPLE_ICS } from "./samples";
import sampleBundle from "./sample-bundle.json";

type Kind = "ics" | "jcal" | "bundle";
type TargetFormat = "ics" | "jcal";

interface Session {
  name: string;
  bytes: Uint8Array;
  kind: Kind;
  inspection?: InspectionResult;
  bundle?: ImportResult;
  derivedIcs?: string;
  loadError?: string;
  loadDiagnostics?: Diagnostic[];
}

let session: Session | null = null;
let conversion: { result: ConvertResult; to: TargetFormat } | null = null;

const $ = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing element #${id}`);
  return node as T;
};

const esc = (value: unknown): string =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

const formatBytes = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`);

const encoder = new TextEncoder();

function download(name: string, data: string | Uint8Array, type = "text/plain"): void {
  const blob = new Blob([typeof data === "string" ? data : data.slice()], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const baseName = (name: string): string => name.replace(/\.[^.]+$/, "") || "calendar";

function severityCounts(diagnostics: readonly Diagnostic[]): { error: number; warning: number; info: number } {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const diagnostic of diagnostics) counts[diagnostic.severity] += 1;
  return counts;
}

function diagnosticTable(diagnostics: readonly Diagnostic[]): string {
  if (diagnostics.length === 0) return '<p class="empty">No diagnostics were reported.</p>';
  const rows = diagnostics
    .map(
      (diagnostic) => `<tr>
        <td><span class="sev sev-${esc(diagnostic.severity)}">${esc(diagnostic.severity)}</span></td>
        <td class="mono">${esc(diagnostic.code)}</td>
        <td class="mono">${esc(diagnostic.sourcePath ?? "")}</td>
        <td>${esc(diagnostic.message)}</td>
        <td class="mono">${esc(diagnostic.status ?? "")}</td>
      </tr>`,
    )
    .join("");
  return `<div class="table-wrap"><table>
    <thead><tr><th>Severity</th><th>Code</th><th>Path</th><th>Message</th><th>Status</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function timeLabel(view: EventView["start"]): string {
  if (!view) return "no start";
  const zone = view.timezone ? ` [${view.timezone}]` : "";
  return `${view.value}${zone} · ${view.kind}`;
}

function recurrenceBlock(recurrence: RecurrenceView): string {
  const head = recurrence.expandable
    ? `${recurrence.instances.length} of ~${recurrence.total} instance(s) previewed${recurrence.truncated ? " (truncated)" : ""}`
    : `Not expanded: ${recurrence.reason ?? "complex rule preserved only"}`;
  const items = recurrence.instances
    .map((instance) => {
      const start = `${instance.start.value}${instance.start.timezone ? ` [${instance.start.timezone}]` : ""} · ${instance.start.kind}`;
      return `<li><span class="${instance.cancelled ? "cancelled" : ""}">${esc(start)}</span><span class="src">${esc(instance.source)}${instance.cancelled ? " · cancelled" : ""}</span></li>`;
    })
    .join("");
  return `<div>
    <p class="footnote" style="margin:0 0 4px">${esc(head)}${recurrence.cancelled ? ` · ${recurrence.cancelled} cancelled` : ""}${recurrence.overrides ? ` · ${recurrence.overrides} override(s)` : ""}</p>
    ${items ? `<ul class="instances">${items}</ul>` : ""}
  </div>`;
}

function eventCard(event: EventView): string {
  const chips: string[] = [];
  if (event.status) chips.push(`<span class="chip">${esc(event.status)}</span>`);
  if (event.sequence !== undefined) chips.push(`<span class="chip muted">seq ${event.sequence}</span>`);
  if (event.recurring) chips.push(`<span class="chip">recurring</span>`);
  chips.push(`<span class="chip muted">${event.alarms} alarm(s)</span>`);
  for (const zone of event.timezoneRefs) chips.push(`<span class="chip muted">${esc(zone)}</span>`);
  for (const name of event.unknownProperties) chips.push(`<span class="chip muted">preserved ${esc(name)}</span>`);
  for (const name of event.extensionProperties) chips.push(`<span class="chip muted">${esc(name)}</span>`);
  const end = event.end ? ` → ${timeLabel(event.end)}` : "";
  return `<article class="card event-card">
    <div class="event-head">
      <h3 class="event-title">${esc(event.summary ?? "(untitled event)")}</h3>
      <span class="event-start">${esc(timeLabel(event.start))}${esc(end)}</span>
    </div>
    ${event.uid ? `<p class="footnote" style="margin:0">UID <span class="mono">${esc(event.uid)}</span>${event.location ? ` · ${esc(event.location)}` : ""}</p>` : ""}
    ${event.rrule ? `<p class="mono" style="margin:0">${esc(event.rrule)}</p>` : ""}
    <div class="event-meta">${chips.join("")}</div>
    ${event.recurrence ? recurrenceBlock(event.recurrence) : ""}
  </article>`;
}

function renderOverview(): string {
  if (!session) return "";
  if (session.loadError) {
    return `<div class="notice error">${esc(session.loadError)}</div>
      ${session.loadDiagnostics?.length ? `<div class="section-title">Diagnostics</div>${diagnosticTable(session.loadDiagnostics)}` : ""}`;
  }
  if (session.kind === "bundle" && session.bundle) {
    const bundle = session.bundle;
    const counts = severityCounts(bundle.diagnostics);
    const resourceRows = bundle.resources
      .map(
        (resource) => `<tr>
          <td class="mono">${esc(resource.id)}</td>
          <td>${esc(resource.resourceType)}</td>
          <td>${esc(resource.title ?? "")}</td>
          <td class="mono">${esc(resource.detectionMethod)}</td>
          <td class="mono">${esc(resource.contentAccess)}</td>
          <td>${resource.sensitiveUrl ? "sensitive URL withheld" : esc(resource.coverageScope ?? "")}</td>
        </tr>`,
      )
      .join("");
    const candidateRows = bundle.candidates
      .map(
        (candidate) => `<tr>
          <td class="mono">${esc(candidate.id)}</td>
          <td>${esc(candidate.title ?? "")}</td>
          <td class="mono">${esc(candidate.timeSemantics)}</td>
          <td class="mono">${esc(candidate.start ?? "—")}</td>
          <td>${esc(candidate.status)}</td>
        </tr>`,
      )
      .join("");
    const excluded = bundle.excluded ?? [];
    return `
      <div class="grid">
        <div class="stat"><div class="stat-label">Bundle status</div><div class="stat-value"><span class="status-pill status-${esc(bundle.status)}">${esc(bundle.status)}</span></div></div>
        <div class="stat"><div class="stat-label">Resources</div><div class="stat-value">${bundle.counts.resources}</div></div>
        <div class="stat"><div class="stat-label">Event candidates</div><div class="stat-value">${bundle.counts.eventCandidates}</div></div>
        <div class="stat"><div class="stat-label">Evidence items</div><div class="stat-value">${bundle.counts.evidence}</div></div>
        <div class="stat"><div class="stat-label">Originals</div><div class="stat-value">${bundle.counts.originals}</div></div>
      </div>

      <div class="section-title">Bundle</div>
      <div class="card"><dl class="kv">
        <dt>Schema</dt><dd class="mono">${esc(bundle.schema ?? "unknown")}</dd>
        <dt>Generator</dt><dd>${esc(bundle.generator ? `${bundle.generator.name} ${bundle.generator.version}` : "not declared")}</dd>
        <dt>Created</dt><dd class="mono">${esc(bundle.createdAt ?? "not declared")}</dd>
        <dt>ICS output</dt><dd>${bundle.ics ? `${bundle.ics.eventCount} event(s) · SHA-256 <span class="mono">${esc(bundle.ics.sha256.slice(0, 24))}…</span>` : "not generated"}</dd>
        <dt>Diagnostics</dt><dd>${counts.error} error(s) · ${counts.warning} warning(s) · ${counts.info} info</dd>
      </dl></div>

      <div class="section-title">Resources</div>
      <div class="table-wrap"><table>
        <thead><tr><th>ID</th><th>Type</th><th>Title</th><th>Detection</th><th>Access</th><th>Notes</th></tr></thead>
        <tbody>${resourceRows || '<tr><td colspan="6" class="empty">No resources.</td></tr>'}</tbody>
      </table></div>

      <div class="section-title">Event candidates</div>
      <div class="table-wrap"><table>
        <thead><tr><th>ID</th><th>Title</th><th>Semantics</th><th>Start</th><th>Status</th></tr></thead>
        <tbody>${candidateRows || '<tr><td colspan="5" class="empty">No event candidates.</td></tr>'}</tbody>
      </table></div>

      ${excluded.length ? `<div class="section-title">Excluded from ICS</div><div class="card"><ul class="list-plain">${excluded
        .map((entry) => `<li><span class="mono">${esc(entry.id)}</span> — ${esc(entry.code)}: ${esc(entry.reason)}</li>`)
        .join("")}</ul></div>` : ""}

      <div class="section-title">Diagnostics</div>
      ${diagnosticTable(bundle.diagnostics)}
    `;
  }

  const inspection = session.inspection;
  if (!inspection) return '<p class="empty">Nothing to show.</p>';
  const counts = severityCounts(inspection.diagnostics);
  const calendars = inspection.calendar ? 1 : 0;
  const timezones = inspection.calendar?.timezones ?? [];
  const notes: string[] = [];
  if (session.kind === "jcal") notes.push("jCal input is inspected through a verified ICS rendering. The Original button returns the original jCal bytes unchanged.");
  if (session.derivedIcs) notes.push("A verified ICS rendering was produced for inspection; it is not presented as the original file.");
  const componentChips = Object.entries(inspection.calendar?.counts ?? {})
    .map(([name, count]) => `<span class="chip muted">${esc(name)} × ${count}</span>`)
    .join("");
  const zoneChips = timezones
    .map((zone) => `<span class="chip">${esc(zone.tzid)}${zone.hasDefinition ? "" : " · no VTIMEZONE"}</span>`)
    .join("");
  const list = (title: string, values: string[], open = false) =>
    values.length
      ? `<details class="card" ${open ? "open" : ""}><summary>${esc(title)} (${values.length})</summary><div class="details-body"><ul class="list-plain">${values
          .map((value) => `<li>${esc(value)}</li>`)
          .join("")}</ul></div></details>`
      : "";

  return `
    ${notes.map((note) => `<div class="notice" style="margin-bottom:14px">${esc(note)}</div>`).join("")}
    <div class="grid">
      <div class="stat"><div class="stat-label">Format</div><div class="stat-value">${session.kind === "jcal" ? "jCal (RFC 7265)" : "iCalendar (ICS)"}</div></div>
      <div class="stat"><div class="stat-label">Input size</div><div class="stat-value">${formatBytes(session.bytes.length)}</div></div>
      <div class="stat"><div class="stat-label">Events</div><div class="stat-value">${inspection.events.length}</div></div>
      <div class="stat"><div class="stat-label">Diagnostics</div><div class="stat-value ${counts.error ? "err" : "ok"}">${counts.error} err · ${counts.warning} warn</div></div>
      <div class="stat"><div class="stat-label">SHA-256 ${session.kind === "jcal" ? "(ICS rendering)" : ""}</div><div class="stat-value mono">${esc(inspection.input.sha256 || "n/a")}</div></div>
    </div>

    <div class="section-title">Calendar</div>
    <div class="card"><dl class="kv">
      <dt>Calendars</dt><dd>${calendars}</dd>
      <dt>VERSION</dt><dd class="mono">${esc(inspection.calendar?.version ?? "unspecified")}</dd>
      <dt>PRODID</dt><dd class="mono">${esc(inspection.calendar?.prodid ?? "unspecified")}</dd>
      <dt>METHOD</dt><dd class="mono">${esc(inspection.calendar?.method ?? "none")}</dd>
      <dt>Line ending</dt><dd class="mono">${esc(inspection.input.lineEnding || "unknown")}</dd>
      <dt>Components</dt><dd><div class="chips">${componentChips || '<span class="chip muted">none</span>'}</div></dd>
      <dt>Time zones</dt><dd><div class="chips">${zoneChips || '<span class="chip muted">none</span>'}</div></dd>
    </dl></div>

    <div class="section-title">Capabilities</div>
    ${list("Understood", inspection.capabilities.understood, true)}
    ${list("Preserved only", inspection.capabilities.preserved)}
    ${list("Unsupported in this version", inspection.capabilities.unsupported)}
    <div class="card" style="margin-top:12px">${inspection.capabilities.notes.map((note) => `<p class="footnote" style="margin:2px 0">${esc(note)}</p>`).join("")}</div>
  `;
}

function renderEvents(): string {
  if (!session) return "";
  if (session.kind === "bundle" && session.bundle) {
    return `<div class="card"><p class="footnote" style="margin:0">Bundle candidates are listed on the Overview tab; generated ICS is available on the Convert tab.</p></div>`;
  }
  const inspection = session.inspection;
  if (!inspection || inspection.events.length === 0) return '<p class="empty">No events were found.</p>';
  const zones = inspection.calendar?.timezones ?? [];
  return `${zones.length ? `<div class="section-title">Time zones</div><div class="chips" style="margin-bottom:18px">${zones
    .map((zone) => `<span class="chip">${esc(zone.tzid)} · ${zone.observances} observance(s)${zone.hasDefinition ? "" : " · no definition"}</span>`)
    .join("")}</div>` : ""}
    <div class="section-title">Events</div>
    <input id="find-event" class="btn" type="search" aria-label="Find events" placeholder="Title, location or UID">
    <p id="match-count" role="status"></p><div id="matches"></div><button class="btn" id="more-events">Show more</button>`;
}

function renderDiagnostics(): string {
  const diagnostics = session?.loadDiagnostics ?? session?.inspection?.diagnostics ?? session?.bundle?.diagnostics ?? [];
  return diagnosticTable(diagnostics);
}

function renderConvert(): string {
  if (!session) return "";
  if (session.kind === "bundle") {
    const bundle = session.bundle;
    if (!bundle) return '<p class="empty">No bundle was imported.</p>';
    return `<div class="notice">Purqiek Discovery Bundles are imported into a reviewed ICS calendar. Candidates that cannot be represented without inventing time semantics are excluded and listed.</div>
      <div class="card" style="margin-top:14px">
        <dl class="kv">
          <dt>Status</dt><dd><span class="status-pill status-${esc(bundle.status)}">${esc(bundle.status)}</span></dd>
          <dt>ICS events</dt><dd>${bundle.ics ? `${bundle.ics.eventCount} included · ${bundle.ics.excluded.length} excluded` : "not generated"}</dd>
          <dt>SHA-256</dt><dd class="mono">${esc(bundle.ics?.sha256 ?? "n/a")}</dd>
        </dl>
        <div class="download-row">
          ${bundle.diagnostics.some(d => d.code === "BUNDLE_LOSSY_BLOCKED") ? '<button class="btn" id="authorize-loss">Allow listed exclusions and generate ICS</button>' : ""}
          ${bundle.ics ? `<button class="btn primary" id="download-bundle-ics">Download generated ICS</button>` : ""}
          <button class="btn" id="download-bundle-report">Download import report</button>
        </div>
      </div>
      ${bundle.excluded?.length ? `<div class="section-title">Excluded</div>${bundle.excluded
        .map((entry) => `<p class="footnote"><span class="mono">${esc(entry.id)}</span> — ${esc(entry.code)}: ${esc(entry.reason)}</p>`)
        .join("")}` : ""}
      <div class="section-title">Import diagnostics</div>
      ${diagnosticTable(bundle.diagnostics)}`;
  }
  const inspection = session.inspection;
  if (session.loadError || !inspection) {
    return `<div class="notice error">This input could not be prepared for conversion.</div>
      ${session.loadDiagnostics?.length ? diagnosticTable(session.loadDiagnostics) : ""}`;
  }
  const defaultTarget: TargetFormat = session.kind === "jcal" ? "ics" : "jcal";
  const target = conversion?.to ?? defaultTarget;
  const result = conversion?.result;
  return `<div class="convert-form">
      <div class="field"><label for="target">Target format</label>
        <select id="target">
          ${session.kind === "jcal" ? `<option value="ics" selected>iCalendar (ICS)</option>` : ""}
          ${session.kind === "ics" ? `<option value="jcal" ${target === "jcal" ? "selected" : ""}>jCal (JSON)</option><option value="ics" ${target === "ics" ? "selected" : ""}>iCalendar (ICS)</option>` : ""}
        </select>
      </div>
      <label class="check"><input type="checkbox" id="allow-lossy" /> Allow lossy conversion</label>
      <button class="btn primary" id="run-convert">Convert</button>
    </div>
    <p class="footnote">Lossy conversions are blocked by default. Conversions are verified structurally before they are reported as normalized.</p>
    ${result ? convertResultBlock(result) : ""}`;
}

function convertResultBlock(result: ConvertResult): string {
  const counts = severityCounts(result.diagnostics);
  const artifactName = `${baseName(session?.name ?? "calendar")}.${result.to === "jcal" ? "jcal.json" : "ics"}`;
  const verification = result.verification.performed
    ? `verified · ${result.verification.equivalent ? "structurally equivalent" : "NOT equivalent"} · ${result.verification.differences} difference(s)`
    : "verification not performed";
  return `<div class="card result">
    <div class="event-head">
      <h3 class="event-title">Result</h3>
      <span class="status-pill status-${esc(result.status)}">${esc(result.status)}</span>
    </div>
    <dl class="kv" style="margin-top:10px">
      <dt>Path</dt><dd>${esc(result.from)} → ${esc(result.to)}</dd>
      <dt>Verification</dt><dd>${esc(verification)}</dd>
      <dt>Diagnostics</dt><dd>${counts.error} error(s) · ${counts.warning} warning(s) · ${counts.info} info</dd>
    </dl>
    ${result.ok ? "" : '<div class="notice warn" style="margin-top:12px">Conversion was blocked or produced no usable artifact. Nothing is offered as a converted calendar.</div>'}
    <div class="download-row">
      ${result.ok && result.output ? `<button class="btn primary" id="download-artifact" data-name="${esc(artifactName)}">Download ${esc(result.to === "jcal" ? "jCal" : "ICS")}</button>` : ""}
      <button class="btn" id="download-convert-report">Download report</button>
    </div>
    ${result.diagnostics.length ? `<div class="section-title">Conversion diagnostics</div>${diagnosticTable(result.diagnostics)}` : ""}
  </div>`;
}

function renderAll(): void {
  if (!session) return;
  $("file-name").textContent = session.name;
  const kindLabel = session.kind === "bundle" ? "Purqiek Discovery Bundle" : session.kind === "jcal" ? "jCal" : "iCalendar";
  const sha = session.inspection?.input.sha256;
  $("file-detail").textContent = `${kindLabel} · ${formatBytes(session.bytes.length)}${sha ? ` · SHA-256 ${sha.slice(0, 16)}…` : ""}`;
  $("panel-overview").innerHTML = renderOverview();
  $("panel-events").replaceChildren();
  $("panel-diagnostics").innerHTML = renderDiagnostics();
  renderConvertPanel();
}

function renderConvertPanel(): void {
  const panel = $("panel-convert");
  panel.innerHTML = renderConvert();
  panel.querySelector("#authorize-loss")?.addEventListener("click", () => {
    if (!session || session.kind !== "bundle") return;
    session.bundle = importDiscoveryBundle(new TextDecoder().decode(session.bytes), { allowLossy: true });
    renderAll();
  });
  const bundleIcs = panel.querySelector<HTMLButtonElement>("#download-bundle-ics");
  if (bundleIcs && session?.bundle?.ics) {
    const ics = session.bundle.ics;
    bundleIcs.addEventListener("click", () => download(`${baseName(session!.name)}.imported.ics`, ics.text, "text/calendar"));
  }
  const bundleReport = panel.querySelector<HTMLButtonElement>("#download-bundle-report");
  if (bundleReport && session?.bundle) {
    bundleReport.addEventListener("click", () =>
      download(`${baseName(session!.name)}.import-report.json`, JSON.stringify(session!.bundle, null, 2), "application/json"),
    );
  }
  const run = panel.querySelector<HTMLButtonElement>("#run-convert");
  if (run) {
    run.addEventListener("click", () => {
      if (!session) return;
      const targetElement = panel.querySelector<HTMLSelectElement>("#target");
      const to = (targetElement?.value ?? "jcal") as TargetFormat;
      const allowLossy = panel.querySelector<HTMLInputElement>("#allow-lossy")?.checked ?? false;
      try {
        const result = convertCalendar(session.bytes, { from: session.kind === "jcal" ? "jcal" : "ics", to, allowLossy });
        conversion = { result, to };
      } catch (error) {
        session.loadError = `Conversion failed unexpectedly: ${(error as Error).message}`;
      }
      renderConvertPanel();
    });
  }
  const artifact = panel.querySelector<HTMLButtonElement>("#download-artifact");
  if (artifact && conversion?.result.ok) {
    artifact.addEventListener("click", () => {
      const result = conversion!.result;
      download(artifact.dataset.name ?? "converted", result.output, result.to === "jcal" ? "application/json" : "text/calendar");
    });
  }
  const report = panel.querySelector<HTMLButtonElement>("#download-convert-report");
  if (report && conversion) {
    report.addEventListener("click", () =>
      download(`${baseName(session?.name ?? "calendar")}.conversion-report.json`, JSON.stringify(conversion!.result, null, 2), "application/json"),
    );
  }
}

function showEvents(): void {
  const panel = $("panel-events");
  if (panel.childElementCount) return;
  panel.innerHTML = renderEvents();
  const search = panel.querySelector<HTMLInputElement>("#find-event");
  const events = session?.inspection?.events;
  if (!events || !search) return;
  const more = $("more-events");
  let matches = events;
  let shown = 0;
  function nextPage(): void {
    const page = matches.slice(shown, shown + 40);
    $("matches").insertAdjacentHTML("beforeend", page.map(eventCard).join(""));
    shown += page.length;
    $("match-count").textContent = shown + " of " + matches.length + " events";
    more.hidden = shown === matches.length;
  }
  more.addEventListener("click", nextPage);
  search.addEventListener("input", () => {
    const query = search.value.trim().toLowerCase();
    matches = events.filter(e => !query || [e.summary, e.location, e.uid].some(v => v?.toLowerCase().includes(query)));
    shown = 0;
    $("matches").replaceChildren();
    nextPage();
  });
  nextPage();
}

function activateTab(name: string): void {
  if (name === "events") showEvents();
  for (const tab of document.querySelectorAll<HTMLButtonElement>(".tab")) {
    tab.classList.toggle("active", tab.dataset.tab === name);
    tab.setAttribute("aria-selected", String(tab.dataset.tab === name));
  }
  for (const panelName of ["overview", "events", "diagnostics", "convert"]) {
    $(`panel-${panelName}`).hidden = panelName !== name;
  }
}

function setSession(next: Session): void {
  session = next;
  conversion = null;
  $("workspace").hidden = false;
  $("empty-note").hidden = true;
  activateTab("overview");
  renderAll();
}

function clearSession(): void {
  session = null;
  conversion = null;
  $("workspace").hidden = true;
  $("empty-note").hidden = false;
  ($("file-input") as HTMLInputElement).value = "";
}

function reportPayload(): string | null {
  if (!session) return null;
  if (session.kind === "bundle") return JSON.stringify(session.bundle ?? { error: session.loadError }, null, 2);
  if (!session.inspection) {
    return JSON.stringify({ name: session.name, kind: session.kind, error: session.loadError ?? null, diagnostics: session.loadDiagnostics ?? [] }, null, 2);
  }
  const { document: _document, ...rest } = session.inspection;
  return JSON.stringify({ ...rest, source: { name: session.name, kind: session.kind, bytes: session.bytes.length } }, null, 2);
}

function loadBytes(name: string, bytes: Uint8Array): void {
  const text = new TextDecoder().decode(bytes);
  const trimmed = text.trimStart();
  const base: Session = { name, bytes, kind: "ics" };

  if (/^begin:vcalendar/i.test(trimmed)) {
    base.inspection = inspectCalendar(bytes);
    setSession(base);
    return;
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (error) {
      base.loadError = `This file starts like JSON but is not valid JSON: ${(error as Error).message}`;
      setSession(base);
      return;
    }
    if (typeof data === "object" && data !== null && !Array.isArray(data) && typeof (data as { schema?: unknown }).schema === "string" && String((data as { schema: string }).schema).startsWith("purqiek-discovery/")) {
      base.kind = "bundle";
      base.bundle = importDiscoveryBundle(text);
      setSession(base);
      return;
    }
    if (Array.isArray(data)) {
      base.kind = "jcal";
      const rendered = convertCalendar(bytes, { from: "jcal", to: "ics" });
      if (rendered.ok) {
        base.derivedIcs = rendered.output;
        base.inspection = inspectCalendar(encoder.encode(rendered.output));
      } else {
        base.loadError = "This jCal document could not be rendered to ICS for inspection.";
        base.loadDiagnostics = rendered.diagnostics;
      }
      setSession(base);
      return;
    }
    base.loadError = "Unrecognized JSON: expected a jCal array or a purqiek-discovery bundle.";
    setSession(base);
    return;
  }

  base.inspection = inspectCalendar(bytes);
  setSession(base);
}

async function loadFile(file: File): Promise<void> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  loadBytes(file.name, bytes);
}

const fileInput = $<HTMLInputElement>("file-input");
$("choose-file").addEventListener("click", (event) => {
  event.stopPropagation();
  fileInput.click();
});
fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (file) void loadFile(file);
});
$("sample-ics").addEventListener("click", (event) => {
  event.stopPropagation();
  loadBytes("sample-weekly.ics", encoder.encode(SAMPLE_ICS));
});
$("sample-bundle").addEventListener("click", (event) => {
  event.stopPropagation();
  loadBytes("sample-bundle.json", encoder.encode(JSON.stringify(sampleBundle)));
});

const dropzone = $("dropzone");
dropzone.addEventListener("click", (event) => {
  if ((event.target as HTMLElement).closest("button")) return;
  fileInput.click();
});
dropzone.addEventListener("keydown", (event) => {
  if (event.target !== dropzone) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    fileInput.click();
  }
});
for (const type of ["dragenter", "dragover"]) {
  dropzone.addEventListener(type, (event) => {
    event.preventDefault();
    dropzone.classList.add("dragover");
  });
}
for (const type of ["dragleave", "drop"]) {
  dropzone.addEventListener(type, (event) => {
    event.preventDefault();
    dropzone.classList.remove("dragover");
  });
}
dropzone.addEventListener("drop", (event) => {
  const file = event.dataTransfer?.files?.[0];
  if (file) void loadFile(file);
});

$("restore-btn").addEventListener("click", () => {
  if (!session) return;
  if (session.kind === "ics") {
    const restored = restoreOriginal(session.bytes);
    if (restored.ok && restored.bytes) {
      download(session.name, restored.bytes, "text/calendar");
      return;
    }
  }
  download(session.name, session.bytes, session.kind === "bundle" || session.kind === "jcal" ? "application/json" : "text/calendar");
});

$("report-btn").addEventListener("click", () => {
  const payload = reportPayload();
  if (!payload || !session) return;
  download(`${baseName(session.name)}.inspection-report.json`, payload, "application/json");
});

$("clear-btn").addEventListener("click", clearSession);

for (const tab of document.querySelectorAll<HTMLButtonElement>(".tab")) {
  tab.addEventListener("click", () => activateTab(tab.dataset.tab ?? "overview"));
}

const dialog = $<HTMLDialogElement>("info-dialog");
$("open-info").addEventListener("click", () => dialog.showModal());
$("close-info").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});

$("version").textContent = `v${VERSION}`;
$("empty-note").hidden = false;
