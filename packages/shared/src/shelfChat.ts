export interface SlateWorkflowCommand {
  name: string;
  body: string;
}

export interface SlateShelfProject {
  title: string;
  phase: string;
}

const COMMAND_NAME = /^\/([a-z][a-z0-9-]{0,40})$/i;

/**
 * Answers a shelf question from the open project list and saved slash commands.
 * The reply is local. It does not call a model and it is not manuscript text.
 */
export function answerSlateShelfChat(
  message: string,
  projects: readonly SlateShelfProject[],
  commands: readonly SlateWorkflowCommand[],
): string {
  const trimmed = message.trim();
  const command = trimmed.match(COMMAND_NAME);
  if (command) {
    const name = command[1]!.toLowerCase();
    if (name === "workflow") {
      if (commands.length === 0) {
        return "No workflow commands yet. This chat did not call a model.";
      }
      const lines = commands.map((item) => `/${item.name} — ${item.body}`);
      return `${lines.join("\n")}\nThis chat did not call a model.`;
    }
    const found = commands.find((item) => item.name.toLowerCase() === name);
    if (!found) return `No workflow command /${name}. This chat did not call a model.`;
    return `${found.body}\nThis chat did not call a model.`;
  }

  const shelf = projects.length === 0
    ? "The shelf has no projects."
    : projects.map((item) => `${item.title} (${item.phase})`).join(", ");
  const named = projects.filter((item) =>
    trimmed.toLowerCase().includes(item.title.toLowerCase()),
  );
  const focus = named.length > 0
    ? named.map((item) => `${item.title} is in ${item.phase}.`).join(" ")
    : `Active projects: ${shelf}`;
  return `${focus} Nothing here is written into a manuscript. This chat did not call a model.`;
}
