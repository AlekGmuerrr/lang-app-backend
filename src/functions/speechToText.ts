import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";

const LANGUAGE_CODES: Record<string, string> = {
  english: "en-US",
  spanish: "es-ES",
  french: "fr-FR",
  german: "de-DE",
  portuguese: "pt-BR",
  italian: "it-IT",
  japanese: "ja-JP",
};

type SttResult = {
  transcript: string;
  recognized: boolean;
};

async function recognizeOnce(
  audioBuffer: Buffer,
  languageKey: string,
  speechKey: string,
  speechRegion: string,
  context: InvocationContext,
): Promise<SttResult> {
  const languageCode = LANGUAGE_CODES[languageKey] || "es-ES";
  // Interactive mode is tuned for short phrases and is lower-latency than conversation.
  const url =
    `https://${speechRegion}.stt.speech.microsoft.com/speech/recognition/interactive/cognitiveservices/v1` +
    `?language=${languageCode}&format=simple`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Ocp-Apim-Subscription-Key": speechKey,
      "Content-Type": "audio/wav; codecs=audio/pcm; samplerate=16000",
      Accept: "application/json",
    },
    body: new Uint8Array(audioBuffer),
  });

  if (!response.ok) {
    const errText = await response.text();
    context.error(`Azure STT error (${languageKey}): ${response.status} ${errText}`);
    throw new Error(`Speech-to-text failed for ${languageKey}`);
  }

  const data: any = await response.json();
  if (data.RecognitionStatus !== "Success" || !data.DisplayText) {
    return { transcript: "", recognized: false };
  }
  return { transcript: data.DisplayText as string, recognized: true };
}

export async function speechToText(
  request: HttpRequest,
  context: InvocationContext,
): Promise<HttpResponseInit> {
  const speechKey = process.env.AZURE_SPEECH_KEY;
  const speechRegion = process.env.AZURE_SPEECH_REGION;

  if (!speechKey || !speechRegion) {
    context.error("Azure Speech credentials are not set.");
    return {
      status: 500,
      jsonBody: { error: "Server misconfigured: missing Azure Speech credentials." },
    };
  }

  const audioBuffer = Buffer.from(await request.arrayBuffer());
  if (!audioBuffer || audioBuffer.length === 0) {
    return { status: 400, jsonBody: { error: "No audio data received." } };
  }

  const languagesParam = (
    request.query.get("languages") ||
    request.query.get("language") ||
    "spanish"
  ).toLowerCase();
  const languages = languagesParam
    .split(",")
    .map((l) => l.trim())
    .filter(Boolean);

  if (languages.length === 0) {
    return { status: 400, jsonBody: { error: "No language specified." } };
  }

  try {
    if (languages.length === 1) {
      const result = await recognizeOnce(
        audioBuffer,
        languages[0],
        speechKey,
        speechRegion,
        context,
      );
      return { jsonBody: result };
    }

    // One upload from the phone; recognize languages in parallel on the server.
    const settled = await Promise.allSettled(
      languages.map((language) =>
        recognizeOnce(audioBuffer, language, speechKey, speechRegion, context),
      ),
    );

    const byLanguage: Record<string, SttResult> = {};
    settled.forEach((result, index) => {
      const language = languages[index];
      if (result.status === "fulfilled") {
        byLanguage[language] = result.value;
      } else {
        context.error(`Azure STT failed for ${language}`, result.reason);
        byLanguage[language] = { transcript: "", recognized: false };
      }
    });

    const primary = byLanguage[languages[0]] ?? {
      transcript: "",
      recognized: false,
    };

    return {
      jsonBody: {
        transcript: primary.transcript,
        recognized: primary.recognized,
        languages: byLanguage,
      },
    };
  } catch (err) {
    context.error("Error calling Azure STT", err);
    return { status: 500, jsonBody: { error: "Unexpected server error." } };
  }
}

app.http("speechToText", {
  methods: ["POST"],
  authLevel: "anonymous",
  handler: speechToText,
});
