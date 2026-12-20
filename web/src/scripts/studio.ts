/**
 * NiftyVid browser client.
 *
 * Connects directly to the public Hugging Face Gradio Space.
 * No Cloudflare Worker, app access key, or user token is required.
 */

const HF_SPACE_ID = "zerogpu-aoti/wan2-2-fp8da-aoti-faster";
const GRADIO_CLIENT_CDN =
  "https://cdn.jsdelivr.net/npm/@gradio/client/dist/index.min.js";

const DEFAULT_NEGATIVE_PROMPT =
  "色调艳丽, 过曝, 静态, 细节模糊不清, 字幕, 风格, 作品, 画作, 画面, 静止, 整体发灰, " +
  "最差质量, 低质量, JPEG压缩残留, 丑陋的, 残缺的, 多余的手指, 画得不好的手部, " +
  "画得不好的脸部, 畸形的, 毁容的, 形态畸形的肢体, 手指融合, 静止不动的画面, " +
  "杂乱的背景, 三条腿, 背景人很多, 倒着走";

type GradioResult = { data: unknown[] };
type GradioApp = {
  predict(endpoint: string, payload: unknown[]): Promise<GradioResult>;
};
type GradioClientModule = {
  Client: { connect(space: string, options?: { token?: string }): Promise<GradioApp> };
  handle_file(file: File): unknown;
};

let gradioModulePromise: Promise<GradioClientModule> | null = null;
let gradioAppPromise: Promise<GradioApp> | null = null;
let connectedToken = "";

async function getGradioApp(token: string): Promise<{
  app: GradioApp;
  handleFile: (file: File) => unknown;
}> {
  if (!gradioModulePromise) {
    gradioModulePromise = import(/* @vite-ignore */ GRADIO_CLIENT_CDN)
      .then((module) => module as GradioClientModule)
      .catch((error) => {
        gradioModulePromise = null;
        throw new Error(
          "The Hugging Face browser client could not load. Check your connection and retry.",
          { cause: error },
        );
      });
  }

  const gradio = await gradioModulePromise;
  if (!gradioAppPromise || connectedToken !== token) {
    connectedToken = token;
    gradioAppPromise = gradio.Client.connect(
      HF_SPACE_ID,
      token ? { token } : {},
    ).catch((error) => {
      gradioAppPromise = null;
      connectedToken = "";
      throw new Error(
        "Could not connect to the public GPU Space. It may be sleeping or temporarily unavailable.",
        { cause: error },
      );
    });
  }

  return { app: await gradioAppPromise, handleFile: gradio.handle_file };
}

// ---------- DOM lookup helpers ----------

const $ = <T extends Element>(sel: string, root: ParentNode = document): T => {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el;
};

const dropzone = $<HTMLLabelElement>("[data-dropzone]");
const fileInput = $<HTMLInputElement>("[data-file-input]");
const dropEmpty = $<HTMLDivElement>("[data-dropzone-empty]");
const dropPreview = $<HTMLImageElement>("[data-dropzone-preview]");
const promptEl = $<HTMLTextAreaElement>("[data-prompt]");
const hfTokenEl = $<HTMLInputElement>("[data-hf-token]");
const durationEl = $<HTMLInputElement>("[data-duration]");
const durationVal = $<HTMLSpanElement>("[data-duration-value]");
const stepsEl = $<HTMLInputElement>("[data-steps]");
const stepsVal = $<HTMLSpanElement>("[data-steps-value]");
const generateBtn = $<HTMLButtonElement>("[data-generate]");
const buttonLabel = $<HTMLSpanElement>("[data-button-label]");
const spinnerEl = $<HTMLSpanElement>("[data-spinner]");
const statusEl = $<HTMLParagraphElement>("[data-status]");
const resultEmpty = $<HTMLDivElement>("[data-result-empty]");
const resultLoad = $<HTMLDivElement>("[data-result-loading]");
const loadingMsg = $<HTMLParagraphElement>("[data-loading-message]");
const resultVideo = $<HTMLVideoElement>("[data-result-video]");
const downloadLink = $<HTMLAnchorElement>("[data-download]");
const historyWrap = $<HTMLDivElement>("[data-history-wrap]");
const historyList = $<HTMLUListElement>("[data-history]");

const state = {
  file: null as File | null,
  busy: false,
};

function acceptFile(file: File) {
  const MAX_BYTES = 8 * 1024 * 1024;
  if (!file.type.startsWith("image/")) {
    setStatus("That doesn't look like an image. PNG, JPG, or WEBP please.", "error");
    return;
  }
  if (file.size > MAX_BYTES) {
    setStatus("Image is over 8 MB. Try compressing it.", "error");
    return;
  }

  state.file = file;
  const reader = new FileReader();
  reader.onload = () => {
    dropPreview.src = reader.result as string;
    dropPreview.classList.remove("hidden");
    dropEmpty.classList.add("hidden");
  };
  reader.readAsDataURL(file);

  refreshGenerateButton();
  setStatus("Image loaded. Add a motion prompt and generate.", "info");
}

fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (file) acceptFile(file);
});

["dragenter", "dragover"].forEach((eventName) =>
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.setAttribute("data-active", "true");
  }),
);
["dragleave", "drop"].forEach((eventName) =>
  dropzone.addEventListener(eventName, () => dropzone.setAttribute("data-active", "false")),
);
dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  const file = (event as DragEvent).dataTransfer?.files?.[0];
  if (file) acceptFile(file);
});

window.addEventListener("paste", (event: ClipboardEvent) => {
  const file = event.clipboardData?.files?.[0];
  if (file) acceptFile(file);
});

function bindRange(input: HTMLInputElement, display: HTMLSpanElement, suffix = "") {
  const sync = () => (display.textContent = input.value + suffix);
  input.addEventListener("input", sync);
  sync();
}
bindRange(durationEl, durationVal, "s");
bindRange(stepsEl, stepsVal);

promptEl.addEventListener("input", refreshGenerateButton);

function refreshGenerateButton() {
  generateBtn.disabled =
    !state.file || promptEl.value.trim().length === 0 || state.busy;
}

type StatusTone = "info" | "error" | "success";
function setStatus(text: string, tone: StatusTone = "info") {
  statusEl.textContent = text;
  statusEl.classList.remove("text-rose-400", "text-mint-glow", "text-slate-500");
  statusEl.classList.add(
    tone === "error" ? "text-rose-400" : tone === "success" ? "text-mint-glow" : "text-slate-500",
  );
}

function setBusy(busy: boolean) {
  state.busy = busy;
  spinnerEl.classList.toggle("hidden", !busy);
  buttonLabel.textContent = busy ? "Generating..." : "Generate video";
  refreshGenerateButton();
}

function showResultState(value: "empty" | "loading" | "ready") {
  resultEmpty.classList.toggle("hidden", value !== "empty");
  resultLoad.classList.toggle("hidden", value !== "loading");
  resultVideo.classList.toggle("hidden", value !== "ready");
  downloadLink.classList.toggle("hidden", value !== "ready");
}

generateBtn.addEventListener("click", async () => {
  if (!state.file || state.busy) return;

  setBusy(true);
  showResultState("loading");
  setStatus("Connecting to the shared GPU. The queue may take a while.");

  const stopMessages = startLoadingMessages();

  try {
    const { app, handleFile } = await getGradioApp(hfTokenEl.value.trim());
    const result = await app.predict("/generate_video", [
      handleFile(state.file),
      promptEl.value.trim(),
      clampInt(Number(stepsEl.value), 4, 8),
      DEFAULT_NEGATIVE_PROMPT,
      clampFloat(Number(durationEl.value), 0.5, 4.9),
      1,
      1,
      42,
      true,
    ]);

    const videoUrl = extractVideoUrl(result.data?.[0]);
    if (!videoUrl) {
      throw new Error("The Space finished but returned no playable video.");
    }

    resultVideo.src = videoUrl;
    downloadLink.href = videoUrl;
    downloadLink.setAttribute("download", `nifty-vid-${Date.now()}.mp4`);
    showResultState("ready");
    setStatus("Done. Your video is ready.", "success");
    addToHistory(videoUrl);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus(`Generation failed: ${message}`, "error");
    showResultState("empty");
  } finally {
    stopMessages();
    setBusy(false);
  }
});

function startLoadingMessages(): () => void {
  const messages = [
    "Uploading image to Hugging Face...",
    "Waiting for a free GPU slot...",
    "Loading fast Wan 2.2 14B weights...",
    "Generating video frames...",
    "Encoding the MP4...",
    "The shared GPU can take a few minutes...",
  ];
  let index = 0;
  loadingMsg.textContent = messages[0]!;
  const timer = window.setInterval(() => {
    index = Math.min(index + 1, messages.length - 1);
    loadingMsg.textContent = messages[index]!;
  }, 8000);
  return () => window.clearInterval(timer);
}

const HF_SPACE_BASE = "https://cbensimon-wan2-2-fp8da-aoti-preview2.hf.space";

function extractVideoUrl(fileData: unknown): string | null {
  if (!fileData) return null;
  if (typeof fileData === "string") {
    return new URL(`/gradio_api/file=${fileData}`, HF_SPACE_BASE).toString();
  }
  if (typeof fileData === "object") {
    const file = fileData as { url?: string; path?: string };
    if (file.url) return new URL(file.url, HF_SPACE_BASE).toString();
    if (file.path) {
      return new URL(`/gradio_api/file=${file.path}`, HF_SPACE_BASE).toString();
    }
  }
  return null;
}

function addToHistory(url: string) {
  historyWrap.classList.remove("hidden");
  const item = document.createElement("li");
  item.className =
    "shrink-0 rounded-md border border-ink-700 overflow-hidden cursor-pointer hover:border-mint-dim transition";

  const video = document.createElement("video");
  video.src = url;
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.className = "w-32 h-20 object-cover";
  item.addEventListener("mouseenter", () => video.play().catch(() => {}));
  item.addEventListener("mouseleave", () => {
    video.pause();
    video.currentTime = 0;
  });
  item.addEventListener("click", () => {
    resultVideo.src = url;
    downloadLink.href = url;
    showResultState("ready");
  });
  item.appendChild(video);
  historyList.prepend(item);
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampFloat(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

showResultState("empty");
refreshGenerateButton();
setStatus("Add an image and prompt to begin.");
