// Banc du prompt partagé du Sales Coach (lib/sales-coach/shared-prompt.ts, plan
// llm-cost-reduction S1) : rejoue l'analyse, le recap et les faits du call d'un
// meeting déjà analysé en mode partagé, et affiche pour chaque appel les tokens
// lus au prix plein, écrits en cache et lus depuis le cache (usage_logs), et si
// chaque sortie est valide. N'écrit rien dans sales_coach_analyses, n'envoie
// rien sur Slack (seuls les logs d'usage sont écrits, comme tout appel).
//
// Usage :
//   node --env-file=.env.local --no-warnings --import ./scripts/ts-hooks/register.mjs scripts/test-shared-cache.mts [analysis_id]

import { db } from "@/lib/db";
import { generateCoachingAnalysis } from "@/lib/sales-coach/run-analysis";
import { generateMeetingRecap, MEETING_RECAP_SYSTEM_PROMPT, meetingRecapTool } from "@/lib/sales-coach/meeting-recap";
import { CALL_FACTS_SYSTEM_PROMPT, callFactsTool, extractCallFacts } from "@/lib/sales-coach/call-facts";
import { buildSharedPrompt } from "@/lib/sales-coach/shared-prompt";
import { SALES_COACH_SYSTEM_PROMPT, salesCoachTool, isProspectAnalysisShapeValid, type SalesCoachAnalysis } from "@/lib/guides/sales-coach";
import { detectOutputLang, outputLangDirective } from "@/lib/sales-coach/language";

const MODEL = "claude-sonnet-5-5";
const id = process.argv[2];
let q = db.from("sales_coach_analyses").select("id, meeting_title, meeting_started_at, transcript_text, audience, recorder_email, internal_emails, participants").eq("status", "done").eq("audience", "prospect").not("transcript_text", "is", null);
q = id ? q.eq("id", id) : q.order("meeting_started_at", { ascending: false });
const { data } = await q.limit(1);
const row = data?.[0] as { id: string; meeting_title: string | null; meeting_started_at: string | null; transcript_text: string; recorder_email: string | null; internal_emails: string[] | null; participants: { name?: string | null; email?: string | null }[] | null } | undefined;
if (!row) throw new Error("No analysed prospect meeting with a transcript");
const transcript = row.transcript_text.slice(0, 60_000);
const outputLang = detectOutputLang(transcript);
const meetingFacts = `## Faits du meeting\n- Date : ${row.meeting_started_at ?? "?"}`;
const started = new Date().toISOString();
console.log(`Meeting: ${row.meeting_title} (${row.id}), transcript ${transcript.length} chars, lang ${outputLang}`);

const shared = buildSharedPrompt({
  coaching: { system: SALES_COACH_SYSTEM_PROMPT, tool: salesCoachTool },
  recap: { system: MEETING_RECAP_SYSTEM_PROMPT, tool: meetingRecapTool },
  callFacts: { system: CALL_FACTS_SYSTEM_PROMPT, tool: callFactsTool(true) },
  meetingTitle: row.meeting_title,
  meetingFacts,
  transcript,
});
const t0 = Date.now();
const coachingP = generateCoachingAnalysis<SalesCoachAnalysis>({
  id: row.id,
  userId: null,
  model: MODEL,
  system: SALES_COACH_SYSTEM_PROMPT,
  tool: salesCoachTool,
  prompt: "",
  outputLang,
  isShapeValid: isProspectAnalysisShapeValid,
  usageTag: "sales_coach_analyze_test",
  label: "prospect",
  shared,
  taskText: `(Pas de contexte de deal pour ce banc.)\n\n${outputLangDirective(outputLang)}`,
});
let readyAt = 0;
void shared.ready.then(() => (readyAt = Date.now() - t0));
const recapP = generateMeetingRecap({ transcript, audience: "prospect", dealSnapshot: null, dealScore: null, priorAnalyses: [], meetingTitle: row.meeting_title, meetingStartedAt: row.meeting_started_at, userId: null, model: MODEL, outputLang, meetingFacts, shared });
const factsP = extractCallFacts({ transcript, withFields: true, meetingTitle: row.meeting_title, meetingStartedAt: row.meeting_started_at, previousContext: "(aucun)", speakers: { recorderEmail: row.recorder_email, internalEmails: row.internal_emails, participants: row.participants }, userId: null, lang: outputLang, shared });
const [coaching, recap, facts] = await Promise.allSettled([coachingP, recapP, factsP]);
console.log(`Recap and call facts released after ${Math.round(readyAt / 1000)} s, all done after ${Math.round((Date.now() - t0) / 1000)} s`);
console.log(`Coaching: ${coaching.status === "fulfilled" ? `ok, meeting_kind=${coaching.value.meeting_kind}` : `FAILED ${(coaching.reason as Error).message}`}`);
console.log(`Recap: ${recap.status === "fulfilled" ? `ok, ${JSON.stringify(recap.value.recap).slice(0, 160)}…` : `FAILED ${(recap.reason as Error).message}`}`);
console.log(`Call facts: ${facts.status === "fulfilled" ? (facts.value.error ? `error ${facts.value.error}` : `ok, ${facts.value.facts.length} facts, next step ${facts.value.next_step ? "yes" : "no"}`) : "FAILED"}`);
await new Promise((r) => setTimeout(r, 2000));
const { data: logs } = await db.from("usage_logs").select("feature, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, created_at").gte("created_at", started).in("feature", ["sales_coach_analyze_test", "sales_coach_recap", "sales_coach_call_facts"]).order("created_at");
for (const l of logs ?? []) console.log(`  ${String(l.feature).padEnd(26)} in ${l.input_tokens} · cache write ${l.cache_write_tokens ?? 0} · cache read ${l.cache_read_tokens ?? 0} · out ${l.output_tokens}`);
