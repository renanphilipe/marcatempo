const STORAGE_KEYS = [
  "llmProvider",
  "llmApiKey",
  "llmBaseUrl",
  "geminiApiKey",
];
const STEP_ORDER = ["extract", "generate", "comment", "done"];

const settingsBtn = document.getElementById("settingsBtn");
const generateBtn = document.getElementById("generateBtn");
const generateBtnText = document.getElementById("generateBtnText");
const pageNotice = document.getElementById("pageNotice");
const statusBox = document.getElementById("statusBox");
const statusIndicator = document.getElementById("statusIndicator");
const statusText = document.getElementById("statusText");
const stepsList = document.getElementById("stepsList");
const previewBox = document.getElementById("previewBox");
const chaptersPreview = document.getElementById("chaptersPreview");
const copyBtn = document.getElementById("copyBtn");
const videoTitleBanner = document.getElementById("videoTitleBanner");
const videoTitleText = document.getElementById("videoTitleText");

let activeTabId = null;
let activeVideoTitle = "";

settingsBtn.addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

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
    } else if (idx < currentIndex) {
      li.classList.add("completed");
    } else if (idx === currentIndex) {
      li.classList.add(state === "error" ? "active" : "active");
    }
  });

  if (state === "loading") {
    statusIndicator.className = "spinner";
    statusIndicator.textContent = "";
  } else if (state === "success") {
    statusBox.classList.add("success");
    statusIndicator.className = "spinner done";
    statusIndicator.textContent = "✅";
  } else if (state === "error") {
    statusBox.classList.add("error");
    statusIndicator.className = "spinner done";
    statusIndicator.textContent = "❌";
  }
}

async function initPopup() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const isYouTubeWatch =
      tab && typeof tab.url === "string" && tab.url.startsWith("https://www.youtube.com/watch");

    if (!isYouTubeWatch) {
      generateBtn.disabled = true;
      pageNotice.textContent =
        "Abra uma página de vídeo do YouTube (youtube.com/watch) para gerar capítulos.";
      pageNotice.hidden = false;
      return;
    }

    activeTabId = tab.id;
    activeVideoTitle = (tab.title || "").replace(/\s*-\s*YouTube$/, "").trim();

    const storage = await chrome.storage.local.get(STORAGE_KEYS);
    const hasApiKey = Boolean((storage.llmApiKey || storage.geminiApiKey || "").trim());
    const isCustomWithUrl =
      storage.llmProvider === "custom" && Boolean((storage.llmBaseUrl || "").trim());

    if (!hasApiKey && !isCustomWithUrl) {
      generateBtn.disabled = true;
      pageNotice.textContent =
        "Configure seu provedor de IA e chave de API nas configurações (⚙️) antes de continuar.";
      pageNotice.hidden = false;
      return;
    }

    pageNotice.hidden = true;
    generateBtn.disabled = false;
  } catch (error) {
    generateBtn.disabled = true;
    pageNotice.textContent = "Não foi possível verificar a aba ativa.";
    pageNotice.hidden = false;
    console.error("MarcaTempo popup init error:", error);
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.action === "STATUS_UPDATE") {
    setStepState(message.step, message.state, message.text);
  }
});

generateBtn.addEventListener("click", async () => {
  if (!activeTabId) return;

  if (activeVideoTitle) {
    videoTitleText.textContent = activeVideoTitle;
    videoTitleBanner.hidden = false;
  }

  generateBtn.disabled = true;
  generateBtnText.textContent = "Processando...";
  previewBox.hidden = true;
  setStepState("extract", "loading", "Extraindo transcrição do vídeo...");

  try {
    const response = await chrome.runtime.sendMessage({
      action: "START_CHAPTER_GENERATION",
      tabId: activeTabId,
    });

    if (response?.ok) {
      setStepState("done", "success", "Concluído!");
      if (response.chapters) {
        chaptersPreview.textContent = response.chapters;
        previewBox.hidden = false;
      }
    } else {
      const errMsg = response?.error || "Ocorreu um erro inesperado.";
      setStepState(response?.step || "extract", "error", errMsg);
    }
  } catch (error) {
    setStepState("extract", "error", "Falha na comunicação com a extensão.");
    console.error("MarcaTempo popup send error:", error);
  } finally {
    generateBtn.disabled = false;
    generateBtnText.textContent = "Gerar e Comentar Tempos";
  }
});

copyBtn.addEventListener("click", async () => {
  const text = chaptersPreview.textContent;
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
