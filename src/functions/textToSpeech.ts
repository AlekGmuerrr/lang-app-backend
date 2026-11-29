import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";

const VOICE_MAP: Record<string, string> = {
  english: "en-US-JennyNeural",
  spanish: "es-ES-ElviraNeural",
  french: "fr-FR-DeniseNeural",
  german: "de-DE-KatjaNeural",
  portuguese: "pt-BR-FranciscaNeural",
  italian: "it-IT-ElsaNeural",
  japanese: "ja-JP-NanamiNeural",
};

const LOCALE_MAP: Record<string, string> = {
  english: "en-US",
  spanish: "es-ES",
  french: "fr-FR",
  german: "de-DE",
  portuguese: "pt-BR",
  italian: "it-IT",
  japanese: "ja-JP",
};

type SpeechSegment = {
  text: string;
  language?: string;
};

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildSsml(segments: SpeechSegment[]): string {
  const voices = segments
    .map((segment) => {
      const languageKey = (segment.language || "spanish").toLowerCase();
      const voice = VOICE_MAP[languageKey] || VOICE_MAP.spanish;
      const locale = LOCALE_MAP[languageKey] || LOCALE_MAP.spanish;
      const text = escapeXml(segment.text.trim());
      if (!text) return "";
      // Break helps the learner hear the switch into Spanish clearly.
      return `<voice name="${voice}"><lang xml:lang="${locale}">${text}</lang><break time="300ms"/></voice>`;
    })
    .filter(Boolean)
    .join("");

  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US">${voices}</speak>`;
}

export async function textToSpeech(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const speechKey = process.env.AZURE_SPEECH_KEY;
  const speechRegion = process.env.AZURE_SPEECH_REGION;

  if (!speechKey || !speechRegion) {
    context.error("Azure Speech credentials are not set.");
    return { status: 500, jsonBody: { error: "Server misconfigured: missing Azure Speech credentials." } };
  }

  let body: { text?: string; language?: string; segments?: SpeechSegment[] };
  try {
    body = (await request.json()) as {
      text?: string;
      language?: string;
      segments?: SpeechSegment[];
    };
  } catch {
    return { status: 400, jsonBody: { error: "Expected JSON body with 'text' or 'segments'." } };
  }

  let segments: SpeechSegment[] = Array.isArray(body.segments) ? body.segments : [];
  if (segments.length === 0) {
    const text = (body.text || "").trim();
    if (!text) {
      return { status: 400, jsonBody: { error: "Missing 'text' or 'segments'." } };
    }
    segments = [{ text, language: body.language || "spanish" }];
  }

  const cleaned = segments
    .map((s) => ({ text: (s.text || "").trim(), language: s.language || "spanish" }))
    .filter((s) => s.text.length > 0);

  if (cleaned.length === 0) {
    return { status: 400, jsonBody: { error: "No speakable text provided." } };
  }

  const ssml = buildSsml(cleaned);
  const url = `https://${speechRegion}.tts.speech.microsoft.com/cognitiveservices/v1`;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": speechKey,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-16khz-128kbitrate-mono-mp3",
        "User-Agent": "language-app-backend",
      },
      body: ssml,
    });

    if (!response.ok) {
      const errText = await response.text();
      context.error(`Azure TTS error: ${response.status} ${errText}`);
      return { status: 502, jsonBody: { error: "Text-to-speech request failed." } };
    }

    const audioBuffer = Buffer.from(await response.arrayBuffer());
    return { status: 200, headers: { "Content-Type": "audio/mpeg" }, body: audioBuffer };
  } catch (err) {
    context.error("Error calling Azure TTS", err);
    return { status: 500, jsonBody: { error: "Unexpected server error." } };
  }
}

app.http("textToSpeech", {
  methods: ["POST"],
  authLevel: "anonymous",
  handler: textToSpeech,
});
