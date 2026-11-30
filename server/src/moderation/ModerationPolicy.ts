import type { Finding, Inspection } from "./FileInspector.js";

/** Bumped whenever a rule changes: every result records the version that produced it. */
export const RULES_VERSION = "2026-12-02.1";

export interface TextSample { where: string; text: string }
export interface Verdict { verdict: "approved" | "pending" | "rejected"; risk: number; reasons: Finding[] }

/**
 * Deterministic text signals (no AI, no paid service): links and contacts that do not belong in a
 * work's card (scams, spam), a text made of one thing repeated. Strong language is NOT judged by a
 * word list - that needs context (docs/COMMUNITY_MODERATION.md §3.1): a context classifier plugs in
 * through TextClassifier and, while there is none, the analysis counts as incomplete.
 */
export function textSignals(samples: readonly TextSample[]): Finding[] {
  const out: Finding[] = [];
  for (const sample of samples) {
    const text = sample.text;
    if (/https?:\/\/|www\.[a-z0-9-]+\.[a-z]{2,}/i.test(text)) out.push({ code: "text.link", severity: "attention", where: sample.where });
    if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(text)) out.push({ code: "text.email", severity: "attention", where: sample.where });
    // Phone numbers in any usual format: (11) 98765-4321, +55 11 98765 4321, 11.98765.4321 - 10 to 13 digits.
    const phones = text.match(/[+(]?\d[\d\s().-]{8,20}\d/g) ?? [];
    if (phones.some(candidate => { const digits = candidate.replace(/\D/g, "").length; return digits >= 10 && digits <= 13; })) out.push({ code: "text.phone", severity: "attention", where: sample.where });
    const words = text.toLowerCase().split(/\s+/).filter(word => word.length > 2);
    if (words.length >= 30 && new Set(words).size / words.length < 0.08) out.push({ code: "text.repetitive", severity: "attention", where: sample.where });
  }
  return out;
}

/** A context classifier (Detoxify/XLM-R, NSFW...) when one is installed; none means "not analyzed". */
export interface TextClassifier { classify(samples: readonly TextSample[]): Promise<Finding[]> }

/**
 * The decision (Phase 1):
 * - rejected: only what is technically certain (a "block" finding: malicious, invalid or unsafe file);
 * - pending: anything that needs a human - an "attention" finding, an incomplete analysis (encrypted
 *   PDF, RAR not inspected, no context classifier yet), a first work - or an inconclusive analysis;
 * - approved: nothing found AND everything analyzed. Even then the work is NOT published: a moderator
 *   approves it (the queue only shows it as low risk).
 */
export function decide(inspection: Inspection | null, signals: readonly Finding[], coverage: { contextClassifier: boolean }): Verdict {
  const reasons: Finding[] = [...(inspection?.findings ?? []), ...signals];
  if (!inspection) reasons.push({ code: "file.not_analyzed", severity: "attention" });
  else if (!inspection.complete) reasons.push({ code: "analysis.incomplete", severity: "attention" });
  if (!coverage.contextClassifier) reasons.push({ code: "analysis.no_context_classifier", severity: "info" });
  const blocks = reasons.filter(reason => reason.severity === "block").length, attention = reasons.filter(reason => reason.severity === "attention").length;
  if (blocks) return { verdict: "rejected", risk: 100, reasons };
  const risk = Math.min(95, attention * 25 + (coverage.contextClassifier ? 0 : 10));
  // Without the context classifier the text was not really read: never "approved".
  if (attention || !coverage.contextClassifier) return { verdict: "pending", risk, reasons };
  return { verdict: "approved", risk, reasons };
}
