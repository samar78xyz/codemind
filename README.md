# CodeMind

CodeMind is a browser-based coding workspace built with React, TypeScript, and Tailwind CSS. The starter project is editable, saves in your browser, and has a live web preview. Its AI assistant starts in a local mock mode, so it makes no external requests by default.

## Architecture

- **Frontend (`src/`)** — React UI, responsive workspace layout, CodeMirror editor, file tree, assistant panel, and preview.
- **Workspace (`src/lib/workspace.ts`)** — project-file model, language selection, starter files, and safe iframe preview assembly. Browser local storage keeps your edits on this device.
- **AI API (`server/index.mjs`)** — small Express server that keeps the Groq key off the browser. Local mock mode exercises the assistant without network calls. GroqCloud requests require `AI_PROVIDER=groq`, `ENABLE_EXTERNAL_AI=true`, and `GROQ_API_KEY`; missing credentials fall back to mock mode. Agent edits are returned as proposals and are applied only after explicit approval in the UI.
- **Build and development** — Vite serves the frontend and proxies `/api` requests to the local API. Tailwind CSS v4 is enabled through its Vite plugin.

## Run it

1. Install Node.js 20.6 or newer.
2. In this folder, run `npm install`, then `npm run dev`.
3. Open the local URL printed by Vite (usually `http://localhost:5173`). Edit a file to see the preview update.
4. Mock chat and agent flows work locally without an API key. To opt into GroqCloud, follow the secure setup below; the server reads `.env` at startup. Requests go only to `https://api.groq.com/openai/v1` using `llama-3.3-70b-versatile` by default. Confirm the model is available for your Groq account before opting in; no live provider check is made. No other provider or custom base URL is used.

### Secure Groq setup

1. Create a Groq API key in your Groq account. Do not paste it into CodeMind chat, source files, browser settings, or any variable beginning with `VITE_`.
2. In the project root, create a private local environment file:

   ```sh
   cp .env.example .env
   chmod 600 .env
   ```

   On Windows, restrict `.env` to your account using the file's security properties.
3. Edit `.env` locally and set these values, replacing the key placeholder only in that local file:

   ```dotenv
   AI_PROVIDER=groq
   ENABLE_EXTERNAL_AI=true
   GROQ_API_KEY=your-key-goes-here
   AI_MODEL=llama-3.3-70b-versatile
   ```

4. Restart `npm run dev`. The key is read by the Express backend and sent to Groq only in its server-side authorization header. It is never sent to the browser or returned by the status endpoint.

`.env` is ignored by Git; keep it that way and never commit it. For a hosted deployment, configure `GROQ_API_KEY` in the host's secret manager and set `AI_PROVIDER=groq` and `ENABLE_EXTERNAL_AI=true` as backend environment variables instead of uploading `.env`.

Mock Mode remains active when `AI_PROVIDER=mock`, when external requests are disabled, or when `GROQ_API_KEY` is missing. Starting the app and checking `/api/ai/status` do not contact Groq; an external request is made only after a user submits a chat or Agent prompt and all three Groq settings are present.

In Agent mode, CodeMind sends the current browser workspace to the configured backend as context. Suggested file edits appear as diffs first; choose **Apply** to save them in the browser workspace or **Reject** to leave files unchanged.

In mock mode, the assistant clearly says it did not generate or change project files. The editor, file tree, saving, and preview work independently of AI configuration.

## Build

Run `npm run build` to type-check and create the production site in `dist/`. `npm start` serves that build and the AI API; set `NODE_ENV=production` first.

Run `npm test` for offline tests of the mock assistant API. They replace `fetch` with a blocking stub, so tests cannot contact any external service.
