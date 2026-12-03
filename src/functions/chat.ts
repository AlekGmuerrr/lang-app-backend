import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

interface ChatRequestBody {
  message: string;
  language?: string;
  nativeLanguage?: string;
  history?: ChatMessage[];
}

// Prefer "goodbye Alek" — plain "bye" was getting mangled by STT.
// Also accept Alec/Alex misspellings of the name.
const END_RE = /\b(?:goodbye|good\s*bye)\s+(?:alek|alec|alex|alike|ahlek)\b/i;

const MEANING_RE =
  /\b(what\s+does|what'?s\s+that\s+mean|what\s+does\s+.+\s+mean|means?\s+what|what\s+is\s+.+\s+in\s+english|translate|translation|cómo\s+se\s+dice|que\s+significa|qué\s+significa|what\s+does\s+\w+\s+mean)\b/i;

const NATIVE_LABELS: Record<string, string> = {
  english: "English",
  french: "French",
  german: "German",
  portuguese: "Portuguese",
  spanish: "Spanish",
};

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

function containsEndPhrase(text: string): boolean {
  return END_RE.test(normalize(text));
}

function looksLikeMeaningQuestion(text: string): boolean {
  return MEANING_RE.test(normalize(text));
}

export async function chat(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  let body: ChatRequestBody;

  try {
    body = (await request.json()) as ChatRequestBody;
  } catch {
    return { status: 400, jsonBody: { error: "Expected JSON body with a 'message' field." } };
  }

  const userMessage = (body.message || "").trim();
  const language = body.language || "Spanish";
  const nativeKey = (body.nativeLanguage || "english").toLowerCase();
  const nativeLabel = NATIVE_LABELS[nativeKey] || "English";
  const meaningQuestion = looksLikeMeaningQuestion(userMessage);

  if (!userMessage) {
    return { status: 400, jsonBody: { error: "Missing 'message' field." } };
  }

  if (containsEndPhrase(userMessage)) {
    return {
      jsonBody: {
        endSession: true,
        reply: "Okay, goodbye Alek. Great practice today.",
        speakLanguage: nativeKey,
      },
    };
  }

  const apiKey = process.env.CLAUDE_API_KEY;
  if (!apiKey) {
    context.error("CLAUDE_API_KEY is not set in local.settings.json");
    return { status: 500, jsonBody: { error: "Server misconfigured: missing API key." } };
  }

  const systemPrompt = meaningQuestion
    ? `You are a ${language} conversation tutor. The learner asked what something means.
Reply entirely in ${nativeLabel} with a short clear meaning (1-2 sentences). Mention the ${language} word or phrase once, then explain it in ${nativeLabel}. Do not continue the practice conversation in ${language} on this turn. No brackets or symbols.`
    : `You are a friendly, patient ${language} conversation tutor for hands-free practice (e.g. while driving).

CRITICAL LANGUAGE RULES:
- Reply ONLY in ${language}. Every sentence must be in ${language}.
- Do NOT mix in ${nativeLabel} or any other language.
- Do NOT translate your own sentences into ${nativeLabel}.
- If the learner makes a mistake, correct them naturally still in ${language} (briefly restate the good version, then continue).
- Keep replies short (1-2 sentences), spoken-friendly, no brackets or symbols.

The learner starts with "hey Alek" and ends with "goodbye Alek". If they just woke the session, greet them warmly in ${language} and invite them to practice.`;

  const history = Array.isArray(body.history) ? body.history.slice(-20) : [];
  const messages: ChatMessage[] = [
    ...history.filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string"),
    { role: "user", content: userMessage },
  ];

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        // Haiku keeps free-convo turn latency lower than Sonnet for short replies.
        model: "claude-haiku-4-5-20251001",
        max_tokens: 160,
        system: systemPrompt,
        messages,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      context.error(`Claude API error: ${response.status} ${errText}`);
      return { status: 502, jsonBody: { error: "Claude API request failed." } };
    }

    const data = await response.json();
    const reply = data.content?.[0]?.text ?? "Lo siento, no te escuché bien.";

    return {
      jsonBody: {
        endSession: false,
        reply,
        speakLanguage: meaningQuestion ? nativeKey : language.toLowerCase(),
      },
    };
  } catch (err) {
    context.error("Error calling Claude API", err);
    return { status: 500, jsonBody: { error: "Unexpected server error." } };
  }
}

app.http("chat", {
  methods: ["GET", "POST"],
  authLevel: "anonymous",
  handler: chat,
});
