# NEXUS offline + online guide

NEXUS works in three AI modes, switched from the **AI chip** in the top bar (next to "System online"):

| Mode | What it uses |
|---|---|
| **Auto** (default) | Web search and cloud AI when the internet *and* the NEXUS server answer. Otherwise the local AI, the saved library and saved pages. If a cloud answer fails, the local AI answers instead. |
| **Online** | Web search and cloud AI only. The local model is never used. |
| **Offline** | Only this device: local AI, the saved library copy and saved web pages. No search or AI request leaves the device, even when the internet is on. |

The AI chip always shows which one is answering: **Cloud AI** (cyan) or **Local AI** (amber). Local answers are
labelled "Local AI · model name · on this device".

## How the offline parts work

- **Local AI**: an open-weight model (Qwen 2.5, Llama 3.2, Gemma 2) runs *inside the browser* on the device's
  graphics chip using WebGPU ([WebLLM](https://github.com/mlc-ai/web-llm)). Nothing is installed; the model is
  downloaded once and kept in the browser's storage. After that it answers with no internet and no cloud AI.
- **Local search**: BM25 ranking in the browser over (a) a copy of the public library's text, kept up to date
  while online, and (b) web pages you saved. The local AI answers with passages from both and cites them.
- **Saved webpages**: "Save offline" under any web result, or paste a link in **Documents → Saved webpages**. The
  page's readable text is stored on the device; folders, search and reading work offline.
- **Offline Wikipedia**: AI chip → *Offline knowledge* → **Get** a pack (Essential knowledge ~1,000 core articles,
  Most-read, Science & technology). Articles are stored on the device; offline search shows them and the local
  AI answers from them. Downloads resume if stopped. Text from Wikipedia, CC BY-SA 4.0.
- **All of Wikipedia**: AI chip → *Offline knowledge* → **All of Wikipedia · every English article** → **Get**.
  Downloads the opening section of every English Wikipedia article (~7.6 million) from Wikimedia's official
  Structured Contents dataset on Hugging Face (`wikimedia/structured-wikipedia`, CC BY-SA 4.0). Only the
  title, short description and abstract columns are fetched (HTTP range requests), in a background worker,
  saved part by part: **Stop** and **Continue** any time, even after closing the browser. Needs several GB to
  download and up to ~10 GB of free space, so it is meant for laptops/desktops. Offline search and the local
  AI then find any article by its title words ("who is Ada Lovelace", "taj mahal", "history of India"); an
  article the question names exactly is shown first. **Delete all of Wikipedia** frees the space.
- **Add documents offline**: Documents → *Add documents offline* (or the normal upload box when offline). PDF,
  DOCX, TXT, HTML and photos are read in the browser (photos and scanned PDF pages with Tesseract OCR); they are
  searchable offline, used by the local AI, and uploaded to your library automatically when back online.
- **App shell**: a service worker caches the site, so NEXUS (best as the installed app) opens without internet.
- **Storage** (IndexedDB `nexus-offline`): library copy, saved pages, local AI conversations. Model files are in
  the browser's Cache Storage. All of this stays after restarts. Searches are never stored.
- Private Vault workspaces are never copied to the device (they stay encrypted on the server).

## Online: Wikipedia knowledge panel

When a search names a person, place, thing or idea that has a Wikipedia article ("who is Ada Lovelace",
"India", "photosynthesis"), a knowledge panel appears above the web results: the article's summary and
picture, plus key facts from Wikidata (born/died with age, capital, head of state, population, area,
currency, founded, CEO, website…). It is fetched straight from the browser using Wikimedia's public APIs
and links to the Wikipedia article and Wikidata item. Not shown in private mode. The AI answer itself also
reads Wikipedia for every question, alongside the web sources.

## First-time setup (do this while online)

1. Open NEXUS in **Chrome, Edge or Brave** on a laptop/desktop, or Chrome on a recent Android phone
   (these support WebGPU). Optional: click **Install NEXUS app** on the home page.
2. Click the **AI chip** in the top bar → under *Local models* click **Get** next to a model:
   - **Qwen 2.5 · 1.5B** — recommended (needs about 1.6 GB of graphics memory)
   - **Qwen 2.5 · 0.5B** — smallest/fastest, for phones and older laptops
   - **Qwen 2.5 Coder · 1.5B** — coding help; **Llama 3.2 · 1B**; **Gemma 2 · 2B**; **Qwen 2.5 · 3B** (strong GPUs)
3. Wait for the progress bar to reach 100%. The model then shows "on device".
4. In the same panel, under *Offline knowledge*, click **Get** on *Essential knowledge* (and others if you like).
5. Use NEXUS online for a minute so the library copy is saved (AI chip → the "Keep a copy…" box is on).
6. Now disconnect: search anything. Local AI answers, the saved library and pages are searched, and saved
   conversations are under **Local chats**.

## Testing checklist

- **A — online**: Auto mode, search → cloud AI answer, web results, documents.
- **B — no internet**: turn Wi-Fi off, open NEXUS (installed app) → it opens; search → amber Local AI answer,
  offline results, saved pages open in Documents; *Local chats* lists earlier conversations.
- **C — online AI down**: in Auto mode, if the cloud answer fails, a Local AI answer appears under it.
  Offline mode while online gives the same local-only behaviour.
- **D — restart**: close and reopen the browser → model still "on device", saved pages and chats still there.

## Troubleshooting

| Problem | Fix |
|---|---|
| "This browser cannot run local AI (it needs WebGPU)" | Use Chrome, Edge or Brave (desktop) or Chrome on Android. Safari and Firefox may not support it yet. |
| "…no graphics chip available" | Browser settings → System → turn on *Use hardware acceleration*, restart the browser. |
| "Not enough graphics memory" / tab crashes | Pick **Qwen 2.5 · 0.5B**. Close other heavy tabs. |
| Download stops | Click **Get** again; finished parts are kept. |
| Model disappeared | The browser cleared storage (low disk, or "clear site data"). Download it again. |
| NEXUS does not open offline | Open it once online first (the installed app works best), then try offline. |
| Saving a page fails | Some sites block robots or need a login; only public HTML pages can be saved. |

Local answers come from a small model's own knowledge plus your saved material. They can be wrong and they
cannot know news after the model was trained; check important facts when you are back online.

## Latest news and scores offline (snapshot)

Live scores and today's news only exist on the internet, so NEXUS keeps a **snapshot**:

- While online (and while the offline sync toggle is on), the browser calls `GET /api/news/snapshot` every 30 minutes.
  The server gathers live cricket scores (ESPNcricinfo RSS) and headlines (Google News RSS: top stories, India, world,
  business, technology, sports, entertainment, science, health, cricket) and caches them for 5 minutes. Nothing about the user is sent.
- The snapshot is stored in the browser (`localStorage` key `nexus.news.v1`). Finished matches are kept for 36 hours.
- Offline, questions like "score of ind vs sl", "live score", "latest news", "tech news" or "news about chandrayaan" show a
  **Last saved … · not live** card with the time it was saved (amber warning when older than 3 hours). The local AI also gets
  the snapshot and answers with its time. If the snapshot has nothing on the question, NEXUS says it needs the internet instead of guessing.

**Test:** open NEXUS online, wait ~15 seconds, turn the internet off, search `what is the score of ind vs sl` or `latest news`.
