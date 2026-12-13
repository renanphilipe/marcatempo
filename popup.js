const STORAGE_KEYS = [
  "llmProvider",
  "llmApiKey",
  "llmModel",
  "llmBaseUrl",
  "geminiApiKey",
  "autoPublish",
];

const PROVIDER_LABELS = {
  gemini: "Google Gemini",
  openai: "OpenAI",
  anthropic: "Anthropic",
  groq: "Groq",
  openrouter: "OpenRouter",
  custom: "Personalizado",
};

const DEFAULT_MODELS = {
  gemini: "gemini-3.5-flash-lite",
  openai: "gpt-4o-mini",
  anthropic: "claude-haiku-4-5",
  groq: "openai/gpt-oss-120b",
  openrouter: "google/gemini-2.5-flash:free",
  custom: "deepseek-chat",
};

const STEP_ORDER = ["extract", "generate", "comment", "done"];

const settingsBtn = document.getElementById("settingsBtn");
const providerBadge = document.getElementById("providerBadge");
const generateBtn = document.getElementById("generateBtn");
const generateBtnText = document.getElementById("generateBtnText");
const autoPublishToggle = document.getElementById("autoPublishToggle");
const pageNotice = document.getElementById("pageNotice");
const pageNoticeText = document.getElementById("pageNoticeText");
const noticeActionBtn = document.getElementById("noticeActionBtn");
const statusBox = document.getElementById("statusBox");
const statusIndicator = document.getElementById("statusIndicator");
const statusText = document.getElementById("statusText");
const stepsList = document.getElementById("stepsList");
const previewBox = document.getElementById("previewBox");
const chaptersPreview = document.getElementById("chaptersPreview");
const copyBtn = document.getElementById("copyBtn");
const publishBtn = document.getElementById("publishBtn");
const retryBtn = document.getElementById("retryBtn");
const videoTitleBanner = document.getElementById("videoTitleBanner");
const videoTitleText = document.getElementById("videoTitleText");

let activeTabId = null;
let activeVideoUrl = "";
let activeVideoTitle = "";
let lastErrorStep = null;

function openOptions() {
  chrome.runtime.openOptionsPage();
}

settingsBtn.addEventListener("click", openOptions);
noticeActionBtn.addEventListener("click", openOptions);

function updateGenerateButtonLabel(isLoading = false) {
  if (isLoading) {
    generateBtnText.textContent = "Processando...";
    return;
  }
  generateBtnText.textContent = autoPublishToggle.checked
    ? "Gerar e Comentar Tempos"
    : "Gerar Capítulos";
}

function showNotice(message, showConfigButton = false) {
  pageNoticeText.textContent = message;
  noticeActionBtn.hidden = !showConfigButton;
  pageNotice.hidden = false;
}

function showChaptersPreview(chapters, showPublish) {
  if (!chapters) return;
  chaptersPreview.value = chapters;
  previewBox.hidden = false;
  publishBtn.hidden = !showPublish;
}

function setStepState(currentStep, state = "loading", customMessage = "") {
  statusBox.hidden = false;
  statusBox.className = "status-box";

  if (customMessage) {
    statusText.textContent = customMessage;
  }

  const items = stepsList.querySelectorAll("li");
  const currentIndex = STEP_ORDER.indexOf(currentStep);

  items.forEach((li) => {
    const stepName = li.dataset.step;
    const idx = STEP_ORDER.indexOf(stepName);
    li.classList.remove("active", "completed");

    if (state === "success" && currentStep === "done") {
      li.classList.add("completed");
    } else if (state === "ready" && idx <= currentIndex) {
      li.classList.add("completed");
    } else if (idx < currentIndex) {
      li.classList.add("completed");
    } else if (idx === currentIndex) {
      li.classList.add("active");
    }
  });

  if (state === "loading") {
    statusIndicator.className = "spinner";
    statusIndicator.textContent = "";
    retryBtn.hidden = true;
    lastErrorStep = null;
  } else if (state === "success" || state === "ready") {
    statusBox.classList.add("success");
    statusIndicator.className = "spinner done";
    statusIndicator.textContent = state === "ready" ? "📝" : "✅";
    retryBtn.hidden = true;
    lastErrorStep = null;
  } else if (state === "error") {
    statusBox.classList.add("error");
    statusIndicator.className = "spinner done";
    statusIndicator.textContent = "❌";
    lastErrorStep = currentStep;
    retryBtn.hidden = false;
  }
}

function applyJobState(job) {
  if (!job) return;
  if (job.videoTitle || activeVideoTitle) {
    videoTitleText.textContent = job.videoTitle || activeVideoTitle;
    videoTitleBanner.hidden = false;
  }

  if (job.step && job.state) {
    setStepState(job.step, job.state, job.text || "");
  }

  const isLoading = job.state === "loading";
  generateBtn.disabled = isLoading;
  publishBtn.disabled = isLoading;
  retryBtn.disabled = isLoading;
  updateGenerateButtonLabel(isLoading);

  if (job.chapters) {
    const canPublish = job.state === "ready" || (job.step === "comment" && job.state === "error");
    showChaptersPreview(job.chapters, canPublish);
  }
}

async function restoreTabJobState() {
  if (!activeTabId) return;
  try {
    const res = await chrome.runtime.sendMessage({
      action: "GET_JOB_STATE",
      tabId: activeTabId,
    });
    const job = res?.job;
    if (job && (!job.videoUrl || job.videoUrl === activeVideoUrl)) {
      applyJobState(job);
    }
  } catch {
    // Ignora falha ao restaurar estado anterior
  }
}

async function initPopup() {
  try {
    const storage = await chrome.storage.local.get(STORAGE_KEYS);
    autoPublishToggle.checked = storage.autoPublish !== false;
    updateGenerateButtonLabel(false);

    const provider = storage.llmProvider || "gemini";
    const savedModel = storage.llmModel || DEFAULT_MODELS[provider] || "";
    const resolvedModel =
      provider === "anthropic" && savedModel === "claude-3-5-haiku-latest"
        ? DEFAULT_MODELS.anthropic
        : savedModel;

    const hasApiKey = Boolean((storage.llmApiKey || storage.geminiApiKey || "").trim());
    const isCustomWithUrl =
      provider === "custom" && Boolean((storage.llmBaseUrl || "").trim());

    if (hasApiKey || isCustomWithUrl) {
      const label = PROVIDER_LABELS[provider] || provider;
      providerBadge.textContent = resolvedModel ? `${label} · ${resolvedModel}` : label;
      providerBadge.hidden = false;
    } else {
      providerBadge.hidden = true;
    }

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const isYouTubeWatch =
      tab && typeof tab.url === "string" && tab.url.startsWith("https://www.youtube.com/watch");

    if (!isYouTubeWatch) {
      generateBtn.disabled = true;
      showNotice(
        "Abra uma página de vídeo do YouTube (youtube.com/watch) para gerar capítulos.",
        false
      );
      return;
    }

    activeTabId = tab.id;
    activeVideoUrl = tab.url;
    activeVideoTitle = (tab.title || "").replace(/\s*-\s*YouTube$/, "").trim();

    if (!hasApiKey && !isCustomWithUrl) {
      generateBtn.disabled = true;
      showNotice(
        "Configure seu provedor de IA e chave de API antes de continuar.",
        true
      );
      return;
    }

    pageNotice.hidden = true;
    generateBtn.disabled = false;
    await restoreTabJobState();
  } catch (error) {
    generateBtn.disabled = true;
    showNotice("Não foi possível verificar a aba ativa.", false);
    console.error("MarcaTempo popup init error:", error);
  }
}

autoPublishToggle.addEventListener("change", async () => {
  await chrome.storage.local.set({ autoPublish: autoPublishToggle.checked }).catch(() => {});
  if (!generateBtn.disabled) {
    updateGenerateButtonLabel(false);
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.action !== "STATUS_UPDATE") return;
  if (message.tabId && activeTabId && message.tabId !== activeTabId) return;

  setStepState(message.step, message.state, message.text);
  if (message.chapters) {
    const canPublish =
      message.state === "ready" || (message.step === "comment" && message.state === "error");
    showChaptersPreview(message.chapters, canPublish);
  }
});

generateBtn.addEventListener("click", async () => {
  if (!activeTabId) return;

  if (activeVideoTitle) {
    videoTitleText.textContent = activeVideoTitle;
    videoTitleBanner.hidden = false;
  }

  generateBtn.disabled = true;
  publishBtn.disabled = true;
  retryBtn.disabled = true;
  updateGenerateButtonLabel(true);
  previewBox.hidden = true;
  setStepState("extract", "loading", "Extraindo transcrição do vídeo...");

  try {
    const response = await chrome.runtime.sendMessage({
      action: "START_CHAPTER_GENERATION",
      tabId: activeTabId,
      autoPublish: autoPublishToggle.checked,
      videoUrl: activeVideoUrl,
      videoTitle: activeVideoTitle,
    });

    if (response?.ok && response.pendingPublish) {
      setStepState("generate", "ready", "Capítulos prontos para revisão!");
      showChaptersPreview(response.chapters, true);
    } else if (response?.ok) {
      setStepState("done", "success", "Concluído!");
      showChaptersPreview(response.chapters, false);
    } else {
      const errMsg = response?.error || "Ocorreu um erro inesperado.";
      setStepState(response?.step || "extract", "error", errMsg);
      if (response?.chapters) {
        showChaptersPreview(response.chapters, true);
      }
    }
  } catch (error) {
    setStepState("extract", "error", "Falha na comunicação com a extensão.");
    console.error("MarcaTempo popup send error:", error);
  } finally {
    generateBtn.disabled = false;
    publishBtn.disabled = false;
    retryBtn.disabled = false;
    updateGenerateButtonLabel(false);
  }
});

retryBtn.addEventListener("click", () => {
  if (lastErrorStep === "comment" && chaptersPreview.value.trim()) {
    publishBtn.click();
    return;
  }
  generateBtn.click();
});

publishBtn.addEventListener("click", async () => {
  if (!activeTabId) return;
  const chapters = chaptersPreview.value.trim();
  if (!chapters) return;

  generateBtn.disabled = true;
  publishBtn.disabled = true;
  publishBtn.textContent = "Publicando...";
  setStepState("comment", "loading", "Publicando comentário no YouTube...");

  try {
    const response = await chrome.runtime.sendMessage({
      action: "PUBLISH_CHAPTERS",
      tabId: activeTabId,
      chapters,
    });

    if (response?.ok) {
      setStepState("done", "success", "Concluído!");
      publishBtn.hidden = true;
    } else {
      const errMsg = response?.error || "Não foi possível publicar o comentário.";
      setStepState("comment", "error", errMsg);
      publishBtn.hidden = false;
    }
  } catch (error) {
    setStepState("comment", "error", "Falha na comunicação ao publicar.");
    console.error("MarcaTempo popup publish error:", error);
  } finally {
    generateBtn.disabled = false;
    publishBtn.disabled = false;
    publishBtn.textContent = "Publicar no YouTube";
  }
});

copyBtn.addEventListener("click", async () => {
  const text = chaptersPreview.value;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    copyBtn.textContent = "Copiado!";
    setTimeout(() => {
      copyBtn.textContent = "Copiar";
    }, 2000);
  } catch (error) {
    console.error("Erro ao copiar capítulos:", error);
  }
});

document.addEventListener("DOMContentLoaded", initPopup);
