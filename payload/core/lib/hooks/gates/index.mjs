import { checklist } from "./checklist.mjs";
import { commitMessage } from "./commit-message.mjs";
import { comments } from "./comments.mjs";
import { guard } from "./guard.mjs";
import { memory } from "./memory.mjs";
import { notify } from "./notify.mjs";
import { ownerAsk } from "./owner-ask.mjs";
import { placement } from "./placement.mjs";
import { plan } from "./plan.mjs";
import { staleChat } from "./stale-chat.mjs";

export const gates = [
  guard,
  commitMessage,
  placement,
  plan,
  comments,
  checklist,
  staleChat,
  ownerAsk,
  memory,
  notify,
];
