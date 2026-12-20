<div align="center">

![NiftyVid: image to video with Wan 2.2](web/public/og.png)

# NiftyVid

**Animate a still image with Wan 2.2 in your browser. Free. Open source.**

[Live demo](https://lilyruizy22-ship-it.github.io/nifty-vid/) · [Original portfolio](https://igorcsis.github.io/niftyai-portfolio/) · [Report an issue](https://github.com/lilyruizy22-ship-it/nifty-vid/issues)

![Astro](https://img.shields.io/badge/Astro-4-FF5D01?logo=astro&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind-3-38BDF8?logo=tailwindcss&logoColor=white)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare%20Workers-F38020?logo=cloudflare&logoColor=white)
![Hugging Face](https://img.shields.io/badge/Hugging%20Face-Wan%202.2-FFD21E?logo=huggingface&logoColor=black)
![License](https://img.shields.io/badge/License-MIT-10B981)

</div>

## What it does

Drop a photo, write a short motion prompt ("slow camera push, leaves drifting"), and a few seconds later you have a short MP4 of that image animated. Under the hood, NiftyVid sends the image and prompt to a public Hugging Face Space running Wan 2.2 image-to-video, the same model class as Runway Gen-3 and Kling, but open source and free to use on a shared GPU.

The site itself is static and hosted on GitHub Pages, so there's nothing to install or sign up for.

## Features

- Drag-and-drop or paste an image straight from the clipboard
- Live prompt with sensible defaults (duration, inference steps)
- In-session history strip with hover-to-preview
- Dark mode interface tuned for long sessions
- Download generated videos as MP4
- No app account; a private access key protects your personal Worker
- Friendly error messages that surface what the upstream actually said, rather than a generic failure

## Tech stack

| Layer | Choice |
|---|---|
| Frontend | Astro 4 + Tailwind 3 + TypeScript |
| Hosting | GitHub Pages (static) |
| Edge proxy | Cloudflare Worker (free tier) |
| Inference | Wan 2.2 image-to-video, on a public Hugging Face Space |
| Tooling | pnpm 9, Wrangler 3, GitHub Actions |

## Architecture

```
[ browser ]  →  [ Cloudflare Worker ]  →  [ HF Space: Wan 2.2 ]
   GH Pages       nifty-vid.workers.dev      public, free GPU
```

The Worker exists for two reasons. Browsers can't reliably call Hugging Face Spaces because of CORS, and we want one stable URL we control so the upstream backend can change without redeploying the static site. Today the Worker proxies to a public Space; tomorrow it could swap to fal.ai, Replicate, or a private Space without touching the frontend.

### The handoff

<p align="center">
  <img src="assets/handoff.svg" alt="A sequence diagram. The browser posts one multipart form to the Worker. The Worker uploads the image to the Gradio Space, submits the job, gets an event id back, opens the server-sent event stream for it, and returns that response body as its own without reading it. The events then flow from the Space through Cloudflare to the browser, which parses the complete event and pulls the video URL out." width="880">
</p>

The Worker does four short calls and then gets out of the way. It opens the
upstream event stream and hands that response body back as its own, unread, so
Cloudflare is just piping bytes between two sockets it already holds. A sixty
second generation costs the Worker the same as a one second one.

The price is that the browser has to speak SSE. `web/src/scripts/studio.ts`
buffers the stream, splits it on blank lines, and waits for the `complete`
event to pull the video URL out of the return tuple. That file and
`worker/src/index.ts` are two halves of one contract.

## Run locally

You need Node 20+, [pnpm](https://pnpm.io/) 9+, and a GitHub clone of this repo. Both lockfiles are v9, which is what CI installs with.

```powershell
# Frontend (Astro dev server on :4321)
cd web
pnpm install
pnpm dev

# Worker proxy (Wrangler local sandbox on :8787) in a second terminal
cd worker
pnpm install
pnpm wrangler dev
```

Open http://localhost:4321 and try a generation. The frontend reads `PUBLIC_WORKER_URL` from `web/.env`, defaulting to `http://localhost:8787` which matches `wrangler dev`.

## Deploy

### Enable GitHub Actions first

This repository is a fork, and GitHub disables workflows on forks until the owner explicitly enables them. Open the repository's **Actions** tab and choose **I understand my workflows, go ahead and enable them**. GitHub documents this fork-specific behavior [here](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflows-in-forked-repositories).

### GitHub Pages

1. Open **Settings → Pages**.
2. Set **Build and deployment → Source** to **GitHub Actions**.
3. The Pages workflow builds `web/` and publishes to `https://lilyruizy22-ship-it.github.io/nifty-vid/`.

### Cloudflare Worker

1. In Cloudflare, open **Workers & Pages** and create a basic Worker named `nifty-vid` once (for example, deploy the Hello World starter). This lets the deployment token be scoped to that Worker.
2. Create an API token with the **Workers Editor** role scoped to the `nifty-vid` Worker. Cloudflare documents the role and Wrangler permissions [here](https://developers.cloudflare.com/workers/authorization/workers/).
3. Copy the **Account ID** from **Workers & Pages → Account Details**; Cloudflare's instructions are [here](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/).
4. In GitHub, open **Settings → Secrets and variables → Actions → Secrets** and add:
   - `CLOUDFLARE_API_TOKEN` — the token from step 2.
   - `CLOUDFLARE_ACCOUNT_ID` — the Account ID from step 3.
   - `APP_ACCESS_KEY` — choose a long random password. Enter the same value in the studio's access-key field. Never commit it to the repository.
   - `HF_TOKEN` — optional Hugging Face read token; the Worker stores it as a secret and sends it only to Hugging Face.
5. Open **Actions → Worker typecheck and deploy → Run workflow** on branch `main`. The workflow checks the Worker, stores the keys as Worker secrets, deploys it, saves `PUBLIC_WORKER_URL` as a repository variable, and triggers a new Pages build automatically.

For a manual Worker deploy, run:

```powershell
cd worker
pnpm install
pnpm wrangler login
pnpm wrangler deploy
```

### Free inference

The Worker currently calls the public Wan 2.2 Space configured in `worker/wrangler.toml`. The Space was showing **Running on ZeroGPU** when checked. Free shared capacity can queue, change, or become unavailable. Hugging Face documents 2 minutes of daily ZeroGPU use for unauthenticated users and 5 minutes for authenticated free accounts; this Space requests the `xlarge` GPU size, which consumes quota at 2× the default rate. Providing the optional `HF_TOKEN` uses your own free-account quota. Quotas reset 24 hours after first GPU use. See the [current ZeroGPU quota documentation](https://huggingface.co/docs/hub/spaces-zerogpu).

## Image handling

The default backend sends each source image to a third-party shared Hugging Face Space for inference. Do not upload images of anyone who has not consented. Do not assume uploads are private or immediately deleted; review Hugging Face's and the Space operator's terms before sending sensitive material.

## Limitations

- This is image-to-video: it animates the image you upload. It does not include a separate image-editing or clothing-removal stage, so prompting a clothed photo to become nude is not a reliable way to create a nude source image. To animate a nude look, the source image already needs to show the intended look.
- The upstream source implements Wan 2.2 14B image-to-video and contains no dedicated nude-image generation feature. It may alter details or fail on complex prompts; likeness preservation is not guaranteed.
- Duration caps at 4.5 seconds at ~720p, in the slider and again in the Worker. The free upstream Space hits its wall-clock limit around 5 seconds and returns nothing, so the cap sits just under it, and it is enforced at the public endpoint rather than only in the page. Long shots and complex multi-character scenes are out of scope.
- The free HF Space is shared, so first calls cold-start (60 to 120 seconds) and peak hours queue up.
- The upstream Space could change or disappear. If it does, the Worker's `HF_SPACE_BASE` env var is the only line to update.
- Workers free tier has wall-clock limits that occasionally clip very long generations. Retry usually works.

## Roadmap

- [ ] Streaming SSE for live progress updates in the UI
- [ ] Optional second keyframe ("last frame") for guided motion
- [ ] Saved generations across sessions (opt-in localStorage)
- [ ] Frame extraction tool to use a generated frame as the next input
- [ ] Swap-able backend: fal.ai for users with API keys

## Credits

- [Wan 2.2](https://huggingface.co/Wan-AI/Wan2.2-I2V-A14B-Diffusers) by Alibaba Tongyi Lab
- The [`cbensimon/wan2-2-fp8da-aoti-preview2`](https://huggingface.co/spaces/cbensimon/wan2-2-fp8da-aoti-preview2) Hugging Face Space that hosts the inference
- [Astro](https://astro.build/), [Tailwind](https://tailwindcss.com/), and [Cloudflare Workers](https://workers.cloudflare.com/) for the boring-but-good parts

## License

MIT. See [LICENSE](LICENSE).

---

Part of the [**NiftyAi**](https://github.com/IgorCSIS/niftyai-portfolio) project family by [Igor Lima](https://github.com/IgorCSIS). Companion to [NiftyStats](https://github.com/IgorCSIS/niftystats).
