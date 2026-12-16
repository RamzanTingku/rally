# AI videos

Two spoken videos with captions about Rally's AI help. Both were recorded on 16 December 2026 on a local copy, with the real AI
service answering. Every client, message and receipt in them is invented. The written guide is [AI.md](../../AI.md).

| # | Video | For | Length |
|---|---|---|---|
| 1 | [The AI helpers in use](1-ai-in-use.mp4) | Anyone: agency owners, staff, people seeing Rally for the first time | About 5 minutes |
| 2 | [How the AI works](2-how-the-ai-works.mp4) | Developers and technical interviewers | About 8 minutes |

## 1. The AI helpers in use

| Starts at | Helper | What you see | Where it is in Rally |
|---|---|---|---|
| 0:26 | Quote from a message | A WhatsApp message in Bangla becomes a priced quote and an enquiry. The total turns out to be above the client's budget | Quotes → Quote from a message |
| 1:24 | Speak | A spoken request is written down, corrected if needed, and becomes a quote | The same window → Speak |
| 2:27 | Write a reply | A reply to a client, in English and then in Bangla, ready for WhatsApp | Pipeline → an enquiry |
| 3:27 | Read a receipt | A photo fills in the expense form | Events → an event → Expenses |
| 4:04 | Ask your business | “How much do clients still owe us?”, a question in Bangla, and one that Rally rightly refuses | Reports |
| 4:50 | What to remember | What the AI never does, and what to check yourself | |

The voice in the Speak part is a computer voice played into the app. Real speech in a noisy room is harder, and Bangla
speech is weaker than English.

## 2. How the AI works

| Starts at | Topic |
|---|---|
| 0:00 | The idea: the model understands, the code decides, a person approves |
| 0:27 | The path of one request, from the browser to the model and back |
| 1:02 | One door to three models: text, pictures and speech |
| 1:28 | Answers with a fixed shape, checked twice, with one retry |
| 1:59 | Why the AI can't invent a price |
| 2:20 | From voice to quote |
| 2:47 | Ask your business: the AI writes a plan, and Rally does the sums |
| 3:22 | What is sent, what never is, and hidden instructions in messages |
| 3:48 | The seven parts an AI feature needs in production |
| 4:13 | Guardrails on what comes in, and answers kept for a while |
| 4:50 | RAG: find the right records first, then answer from them |
| 5:23 | The model gateway: limits, a backup model and one place for keys |
| 5:53 | Checking every answer, and what is logged |
| 6:28 | Evals: a score for the AI, and what it is today |
| 7:02 | Limits, and what the first test with a real key taught us |
| 7:38 | Where to find the code |

## Record them again

On a Mac with Google Chrome and ffmpeg, the local apps running ([how](../../RUNNING.md)), the sample agency in place
and a real `AI_API_KEY` in `.env`:

```bash
node --env-file=.env tools/demo-video/ai.mjs
```

Add `1` or `2` to make only that one. The first adds an enquiry, a quote and an expense to the sample agency. The AI words its
answers a little differently each time, so watch the result before sharing it.
