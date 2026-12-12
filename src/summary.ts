import type { PluginIndex, Problem, ReleaseRef } from "./types.ts";

export type Mode = "delta" | "full-rebuild";

export interface RunReport {
  mode: Mode;
  repositories: string[];
  added: ReleaseRef[];
  /** Releases in the committed index that a full rebuild dropped. Always empty in delta mode. */
  removed: ReleaseRef[];
  /** Set when a full rebuild could not read the committed index to diff against. */
  committedUnreadable?: string;
  problems: Problem[];
  /** Listing files that were not stored; their releases are indexed all the same. */
  listingWarnings: Problem[];
  index: PluginIndex;
}

const ref = (r: ReleaseRef) => `${r.id}@${r.version}`;

// Workflow command data must have %, CR and LF escaped.
export function escapeCommand(text: string): string {
  return text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

export function renderAnnotations(problems: Problem[]): string {
  return problems
    .map((p) => `::warning::${escapeCommand(`${p.repository} ${p.tag}: ${p.reason}`)}\n`)
    .join("");
}

function cell(text: string): string {
  return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

function problemTable(heading: string, problems: Problem[]): string[] {
  const rows = problems.length
    ? [
        "| Repository | Tag | Reason |",
        "| --- | --- | --- |",
        ...problems.map((p) => `| ${cell(p.repository)} | ${cell(p.tag)} | ${cell(p.reason)} |`),
      ]
    : ["None."];
  return [`### ${heading} (${problems.length})`, "", ...rows];
}

export function renderSummary(report: RunReport): string {
  const releaseCount = [...report.index.plugins.values()].reduce((n, p) => n + p.releases.length, 0);
  const lines = [
    `## Plugin index (${report.mode === "delta" ? "delta" : "full rebuild"})`,
    "",
    `Index holds ${report.index.plugins.size} plugins and ${releaseCount} releases.`,
    "",
    `Repositories read (${report.repositories.length}): ${
      report.repositories.length ? report.repositories.map((r) => `\`${r}\``).join(", ") : "none"
    }`,
    "",
    `### Added (${report.added.length})`,
    "",
    ...(report.added.length
      ? report.added.map((r) => `- \`${ref(r)}\` from \`${r.repository}\``)
      : ["None."]),
    "",
  ];
  if (report.mode === "full-rebuild") {
    lines.push(`### Removed (${report.removed.length})`, "");
    if (report.committedUnreadable) {
      lines.push(`Committed index could not be read, so removals are unknown: ${report.committedUnreadable}`);
    } else if (report.removed.length) {
      lines.push(...report.removed.map((r) => `- \`${ref(r)}\` from \`${r.repository}\``));
    } else {
      lines.push("None.");
    }
    lines.push("");
  }
  lines.push(
    ...problemTable("Skipped", report.problems),
    "",
    ...problemTable("Listing warnings", report.listingWarnings),
  );
  return `${lines.join("\n")}\n`;
}

export function renderCommitMessage(report: RunReport): string {
  const subject = report.mode === "delta" ? "Update plugin index" : "Rebuild plugin index";
  const body = [...report.added.map((r) => `+${ref(r)}`), ...report.removed.map((r) => `-${ref(r)}`)];
  return body.length ? `${subject}\n\n${body.join("\n")}\n` : `${subject}\n`;
}
