# lang-app-backend

Azure Functions (Node / TypeScript) API for the hands-free Spanish learning app.

Keeps Azure Speech and Claude API keys on the server. The mobile client calls these HTTP endpoints only.

## Endpoints

| Function | Method | Purpose |
|---|---|---|
| `speechToText` | POST | Azure Speech STT. Optional `?languages=spanish,english` runs recognizers in parallel on one upload |
| `textToSpeech` | POST | Azure Speech TTS. Accepts multi-segment SSML (Spanish + native-language coaching) |
| `chat` | POST | Claude Haiku tutor. Spanish-only replies except meaning questions |

Default local base URL: `http://<LAN-IP>:7071/api`

## Pair with

Mobile app: [lang-app-frontend](https://github.com/AlekGmuerrr/lang-app-frontend)

## Setup

1. Install Azure Functions Core Tools and Node 18+.

2. Install dependencies:

```bash
npm install
```

3. Create `local.settings.json` in this directory (gitignored):

```json
{
  "IsEncrypted": false,
  "Values": {
    "FUNCTIONS_WORKER_RUNTIME": "node",
    "AzureWebJobsStorage": "UseDevelopmentStorage=true",
    "CLAUDE_API_KEY": "your-key",
    "AZURE_SPEECH_KEY": "your-key",
    "AZURE_SPEECH_REGION": "eastus"
  }
}
```

4. Start listening on all interfaces so a phone on LAN can reach you:

```bash
npm start
```

(`npm start` runs `func start --address 0.0.0.0 --cors *`.)

## Main folders

| Path | Purpose |
|---|---|
| `src/functions/speechToText.ts` | STT proxy |
| `src/functions/textToSpeech.ts` | TTS proxy |
| `src/functions/chat.ts` | Claude chat + end-session detection |
| `host.json` | Functions host config |

## Security notes

- `local.settings.json` is gitignored — never commit API keys.
- Functions are currently `authLevel: anonymous` for local demos. Before production, verify Firebase ID tokens (or similar) and tighten CORS.
- `AzureWebJobsStorage` unhealthy warnings with Azurite locally are usually harmless for these HTTP triggers.
