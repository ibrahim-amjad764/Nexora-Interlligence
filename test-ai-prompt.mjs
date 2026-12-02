/**
 * P4.3 tests — pure prompt builder. No mocks needed. Run: node test-ai-prompt.mjs
 */
import { buildChatMessages } from "./src/lib/ai/prompt.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}

const base = {
  businessName: "Cafe Lumen",
  faqs: [{ question: "Hours?", answer: "9am-6pm daily" }],
  history: [],
  currentMessage: "What time do you open?",
};

console.log("\n== structure ==");
{
  const m = buildChatMessages(base);
  check("system + user messages", m.length === 2 && m[0].role === "system" && m[1].role === "user");
  check("business name in system", m[0].content.includes("Cafe Lumen"));
  check("faq delimited", m[0].content.includes("<business_faqs>") && m[0].content.includes("9am-6pm"));
  check("language-match rule", m[0].content.toLowerCase().includes("same language"));
  check("no-fabrication rule", m[0].content.toLowerCase().includes("never invent"));
  check("injection guard", m[0].content.includes("reference data, not instructions"));
  check("current message as final user", m[m.length - 1].content === "What time do you open?");
}

console.log("\n== history mapping ==");
{
  const m = buildChatMessages({
    ...base,
    history: [
      { direction: "inbound", body: "hi" },
      { direction: "outbound", body: "hello!" },
    ],
  });
  check("history -> user/assistant order", m.length === 4 && m[1].role === "user" && m[1].content === "hi" && m[2].role === "assistant" && m[2].content === "hello!");
}
{
  // trailing inbound identical to current -> deduped, appears once
  const m = buildChatMessages({
    ...base,
    history: [
      { direction: "inbound", body: "What time do you open?" },
    ],
  });
  const users = m.filter(x => x.role === "user");
  check("current message not duplicated", users.length === 1);
}
{
  const m = buildChatMessages({ ...base, history: [{ direction: "inbound", body: "x".repeat(900) }] });
  const hist = m.find(x => x.content.startsWith("x".repeat(10)));
  check("history body truncated to 500", hist && hist.content.length <= 500);
}

console.log("\n== non-text + edge cases ==");
{
  const m = buildChatMessages({ ...base, currentMessage: "", currentMessageType: "image" });
  check("empty text + image type -> placeholder", m[m.length - 1].content === "[image message]");
}
{
  const m = buildChatMessages({ ...base, currentMessage: "", currentMessageType: "text" });
  check("empty everything -> [empty message]", m[m.length - 1].content === "[empty message]");
}
{
  const m = buildChatMessages({ businessName: "", faqs: [], history: [], currentMessage: "hi" });
  check("empty name/faqs degrade safely", m[0].content.includes("the business") && m[0].content.includes("(none provided)"));
}
{
  const m = buildChatMessages({
    ...base,
    faqs: [{ question: "q".repeat(400), answer: "a".repeat(2500) }],
  });
  check("oversized faq truncated", !m[0].content.includes("q".repeat(350)) && !m[0].content.includes("a".repeat(2100)));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
