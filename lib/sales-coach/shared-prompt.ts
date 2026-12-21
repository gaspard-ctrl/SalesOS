// Transcript partagé entre les trois appels du Sales Coach sur un même meeting
// (analyse coaching, recap, faits du call) par le cache de prompt d'Anthropic
// (plan __documentation/llm-cost-reduction-plan.md, levier S1, accord d'Arthur
// du 2026-12-11, réglage sales_coach_shared_cache).
//
// Le cache ne sert que si le début de la requête est identique octet pour
// octet : mêmes outils, même prompt système, même premier bloc de message.
// Les trois appels déclarent donc les TROIS outils (même ordre) et le même
// système (les trois consignes, chacune dans sa section) ; le premier bloc du
// message porte le meeting (faits + transcription). Le second bloc, propre à
// chaque appel, nomme la tâche et apporte son contexte (deal, analyses
// précédentes, langue). Les consignes elles-mêmes ne changent pas.
//
// Le cache n'est lisible qu'une fois la première réponse commencée : l'analyse
// part d'abord, le recap et les faits du call partent dès son premier
// événement de flux (quelques secondes), pas à sa fin.

import type Anthropic from "@anthropic-ai/sdk";

export type SharedTask = "coaching" | "recap" | "call_facts";

export type SharedPrompt = {
  tools: Anthropic.Tool[];
  system: Anthropic.TextBlockParam[];
  meetingBlock: Anthropic.TextBlockParam;
  toolName: Record<SharedTask, string>;
  // Résolu au premier événement de l'analyse (cache écrit), ou au plus tard
  // après READY_TIMEOUT_MS, ou si l'analyse échoue.
  ready: Promise<void>;
  markReady: () => void;
};

const READY_TIMEOUT_MS = 30_000;

const TASK_LABEL: Record<SharedTask, string> = {
  coaching: "ANALYSE COACHING",
  recap: "RECAP DU MEETING",
  call_facts: "FAITS DU CALL",
};

export function buildSharedPrompt(args: {
  coaching: { system: string; tool: Anthropic.Tool };
  recap: { system: string; tool: Anthropic.Tool };
  callFacts: { system: string; tool: Anthropic.Tool };
  meetingTitle: string | null;
  meetingFacts: string;
  transcript: string;
}): SharedPrompt {
  const tools = [args.coaching.tool, args.recap.tool, args.callFacts.tool];
  const systemText = [
    `Ce même meeting sert à trois tâches distinctes, décrites ci-dessous. Chaque requête n'en demande qu'UNE, nommée dans le dernier bloc du message ("TÂCHE À FAIRE") : applique uniquement les consignes de cette tâche, réponds uniquement avec son outil, et ignore les deux autres sections.`,
    ``,
    `=== TÂCHE "${TASK_LABEL.coaching}" (outil ${args.coaching.tool.name}) ===`,
    args.coaching.system,
    ``,
    `=== TÂCHE "${TASK_LABEL.recap}" (outil ${args.recap.tool.name}) ===`,
    args.recap.system,
    ``,
    `=== TÂCHE "${TASK_LABEL.call_facts}" (outil ${args.callFacts.tool.name}) ===`,
    args.callFacts.system,
  ].join("\n");
  const meetingText = [`## Meeting`, `- Titre : ${args.meetingTitle ?? "?"}`, ``, args.meetingFacts, ``, `## Transcription`, args.transcript].join("\n");

  let resolve: () => void = () => undefined;
  const ready = new Promise<void>((r) => {
    resolve = r;
  });
  const timer = setTimeout(() => resolve(), READY_TIMEOUT_MS);
  const markReady = () => {
    clearTimeout(timer);
    resolve();
  };

  return {
    tools,
    system: [{ type: "text", text: systemText, cache_control: { type: "ephemeral" } }],
    meetingBlock: { type: "text", text: meetingText, cache_control: { type: "ephemeral" } },
    toolName: { coaching: args.coaching.tool.name, recap: args.recap.tool.name, call_facts: args.callFacts.tool.name },
    ready,
    markReady,
  };
}

/** Message d'un appel : le meeting (bloc en cache) puis la tâche et son contexte. */
export function sharedMessages(shared: SharedPrompt, task: SharedTask, taskText: string): Anthropic.MessageParam[] {
  return [
    {
      role: "user",
      content: [
        shared.meetingBlock,
        {
          type: "text",
          text: `## TÂCHE À FAIRE : ${TASK_LABEL[task]}\nApplique les consignes de la section "${TASK_LABEL[task]}" du prompt système et réponds avec l'outil ${shared.toolName[task]}, et lui seul.\n\n${taskText}`,
        },
      ],
    },
  ];
}

/** Tokens de cache d'une réponse, pour logUsage. */
export function cacheTokens(usage: Anthropic.Usage): { read: number | null; write: number | null } {
  return { read: usage.cache_read_input_tokens ?? null, write: usage.cache_creation_input_tokens ?? null };
}
