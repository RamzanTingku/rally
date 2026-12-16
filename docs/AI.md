# AI help in Rally

Prefer to watch? [The helpers in use](demo/ai/1-ai-in-use.mp4) and [how they work](demo/ai/2-how-the-ai-works.mp4).

Rally has five AI helpers. Each one prepares a draft. A person checks it, and nothing is saved or sent until they click.

| Helper | Where | What it does |
|---|---|---|
| Quote from a message | **Quotes → Quote from a message** | Reads a pasted WhatsApp or Facebook message and suggests the client's details and quote lines |
| Speak a quote | **Quotes → Quote from a message → Speak** | Writes down what you say, up to two minutes, so the helper above can read it |
| Reply writer | **Pipeline → open an enquiry → Write a reply** | Writes the next message to the client, in Bangla or English |
| Receipt reader | **Events → open an event → Expenses → Read a receipt** | Fills in the expense form from a photo |
| Ask your business | **Reports** | Turns a question into a report and shows the figures |

## Switch it on

1. Sign up at <https://console.groq.com> and create an API key.
2. Put it in `.env` as `AI_API_KEY=…`. Never commit it.
3. Restart the API.

While `AI_API_KEY` is empty, AI is off: the buttons don't show, and the Reports page says so. On Render, set `AI_API_KEY` in the service's Environment page. Use a separate key for dev and live.

| Setting | Default | What it's for |
|---|---|---|
| `AI_API_KEY` | empty (off) | The provider's key |
| `AI_BASE_URL` | `https://api.groq.com/openai/v1` | The provider's address |
| `AI_MODEL` | `openai/gpt-oss-120b` | The model that reads and writes text |
| `AI_FALLBACK_MODEL` | `openai/gpt-oss-20b` on Groq, else none | Answers when `AI_MODEL` is busy or down. `none` switches it off |
| `AI_VISION_MODEL` | `AI_MODEL` if set, else `qwen/qwen3.8-27b` | The model that reads receipts. It must accept pictures |
| `AI_SPEECH_MODEL` | `whisper-large-v3` | The model that writes down speech |
| `AI_SPEECH_FALLBACK_MODEL` | `whisper-large-v3-turbo` on Groq, else none | Writes down speech when the first is busy or down |
| `AI_DAILY_PER_AGENCY` | `50` | Requests one agency may make a day, all helpers together. Answers from the cache are free |

To change provider, change these settings. It must offer an OpenAI-style chat API with `json_schema` answers, and an OpenAI-style `/audio/transcriptions` for speech. No code changes.

## What leaves Rally

| Helper | Sent to the provider | Never sent |
|---|---|---|
| Quote from a message | The pasted message, including any name or phone number in it; catalogue names, descriptions and units | Costs, prices, other clients |
| Speak a quote | The recording. Rally doesn't keep it | Anything else |
| Reply writer | The client's first name, what they wrote in the enquiry, what has happened since that they know about, your agency's name, and what you asked it to say | Phone and email, also when typed inside the message; staff notes |
| Receipt reader | The picture, made smaller | Anything else about the event |
| Ask your business | The question and today's date | Any of the agency's records |

Card numbers, passwords and keys are taken out of all text first, and contact details too, except in **Quote from a message**, whose job is to read them.

We chose Groq because its terms say it doesn't train on what customers send, and it doesn't keep it by default. It may keep data for up to 30 days to look into abuse or faults; zero retention can be switched on in its console. Read the current terms before going live: [your data](https://console.groq.com/docs/your-data), [services agreement](https://console.groq.com/docs/legal/services-agreement). Tell clients in your privacy notice that an AI service helps read their messages.

## Ready for production

Every request goes through one gateway, `packages/service-kit/src/ai.ts`, in this order:

| Part | What it does | Where |
|---|---|---|
| **1. Input guardrails** | Takes out contact details, secrets, card numbers, invisible characters and sentences that try to give the AI orders ("ignore all previous instructions"). Refuses more than 40,000 characters | `ai-guard.ts` |
| **2. Caching** | The same question in the same agency within ten minutes gets the same answer at once, for free. **Write another** always asks again | `ai.ts` |
| **3. RAG pipeline** | A quote is drafted from the agency's own catalogue: Rally fetches it, puts what matches the message first when it is long, and the AI may only pick from it by code | `ai-search.ts`, `bestMatches` in `ai-draft.ts` |
| **4. Model gateway** | One door to any provider, shared by every service, with a daily limit. When the first model is busy, down or twice wrong, the second answers, and a model that is away gets a rest. Receipts have no second model | `ai.ts` |
| **5. Output validation** | The answer must fit a fixed shape and hold no link or email that wasn't in the data. A reply can't state a price or discount nobody gave, or be in the wrong language. A phone number must be in the message. A wrong answer is sent back once with the reason | `ai.ts`, `replyProblem`, `draftProblem`, `planProblem` |
| **6. Observability** | One `ai request` line in the API's log for each request: helper, outcome, model, tries, time, tokens, what was taken out. Never the text. **Reports → Ask your business → AI use today** shows the agency's totals | `GET /ai/usage` |
| **7. Evals** | `pnpm ai:evals` asks the real AI made-up questions and marks the answers. Fails below 90%. Receipts and speech aren't in it yet | `tools/ai-evals.mjs`, [latest result](AI-EVALS.md) |

The search matches words, not meaning, because Groq has no embedding model. A Bangla message doesn't find an English catalogue name this way, so a catalogue of up to 200 items and 50 packages is always sent whole.

The guardrail that spots orders to the AI knows common wordings only. What really protects the agency is that the AI can't save, send or look anything up.

## How mistakes are kept out

- **Prices come from the catalogue.** The AI can only pick items by a short code. Codes it makes up are dropped.
- **Figures come from Rally.** For a question, the AI only picks the report: which records, dates and grouping. Rally fetches the records the person is already allowed to see and does the sums. The page shows how the question was understood.
- **Answers must fit a fixed shape.** Anything else is refused with a message to try again.
- **Text from strangers is data.** A client's message can't give the AI new instructions, and the AI has no way to save, send or look anything up.
- **Nothing is logged.** Prompts and answers hold clients' details, so they stay out of logs and errors.

## Limits

- The provider's free allowance is shared by every agency on one key. In December 2026 Groq gave 100 requests a day for each model, so the backup model doubles it, and a run of the evals uses a good part. See your own limits at <https://console.groq.com/settings/limits>.
- The daily count, the cache and today's numbers are kept in memory, so they start again when the API restarts.
- Visitors to the public demo may try every helper, as nothing is saved. They share the demo agency's daily count, and one address may ask 10 times an hour.
- On the free plan, `qwen/qwen3.8-27b` may write only 1,000 tokens a minute for everyone together, and it sometimes breaks the answer's shape in Bangla. So it only reads receipts: about one a minute. Text goes to `openai/gpt-oss-120b`.
- When an answer doesn't fit, Rally asks once more by itself.
- Bangla speech is weaker than English, and the provider doesn't promise it. In a first try with a computer voice, numbers and several words came out misspelt. Names, numbers and noisy rooms are the weak spots. The words land in the message box, so correct them before going on.
- The AI can misread handwriting, dates and mixed spelling. That's why every draft is checked.
- "Ask your business" reads the newest 200 quotes, 200 enquiries and 2,000 payments, and says so when there may be more.

## For developers

- One client: `packages/service-kit/src/ai.ts`. Callers pass instructions, data and a zod schema, and get an answer that fits it or an error.
- Routes: `POST /quotes/ai-listen`, `POST /quotes/ai-draft` `GET /ai` and `GET /ai/usage` (sales), `POST /leads/:id/ai-reply` (leads), `POST /expenses/read-receipt` (money), `POST /reports/ask` (reports).
- Sums for questions: `packages/shared/src/ask.ts`. Screens: `apps/admin/src/ai.tsx` and `ask.tsx`.
- After changing a model or an instruction, run `pnpm ai:evals`. It needs a key and uses about 13 requests.
- Tests use a stand-in AI, so they need no key and cost nothing.
