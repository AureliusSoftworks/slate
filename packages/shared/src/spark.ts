export interface SlateSparkTurn {
  reply: string;
  /** Set only when the writer has chosen a direction. The manuscript stays untouched. */
  direction: string | null;
}

const ACCEPT_NOTE = "Nothing is on the manuscript until you accept this direction. No model was called.";

/**
 * A local kickstart. The assistant offers a direction and waits.
 * This does not write prose.
 */
export function sparkSlateTurn(input: {
  title: string;
  spark: string;
  message: string;
}): SlateSparkTurn {
  const title = input.title.trim() || "this story";
  const spark = input.spark.trim();
  const message = input.message.trim();
  const follow = spark
    ? `Follow the spark: ${spark}`
    : `Open ${title} on one concrete moment.`;
  const smaller = `Start smaller than ${title}: one room, one object, one choice.`;

  if (!message || /don'?t know|not sure|help|stuck/i.test(message)) {
    return {
      reply: `Two directions.\nA. ${follow}\nB. ${smaller}\nPick A, B, or write your own. ${ACCEPT_NOTE}`,
      direction: null,
    };
  }
  if (/^a\b/i.test(message)) {
    return { reply: `Direction: ${follow} ${ACCEPT_NOTE}`, direction: follow };
  }
  if (/^b\b/i.test(message)) {
    return { reply: `Direction: ${smaller} ${ACCEPT_NOTE}`, direction: smaller };
  }
  return {
    reply: `Direction: ${message} ${ACCEPT_NOTE}`,
    direction: message,
  };
}
