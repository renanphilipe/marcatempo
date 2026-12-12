const STORAGE_KEYS = {
  provider: "llmProvider",
  apiKey: "llmApiKey",
  model: "llmModel",
  baseUrl: "llmBaseUrl",
  legacyGeminiKey: "geminiApiKey",
};

const DEFAULT_MODELS = {
  gemini: "gemini-3.5-flash-lite",
  openai: "gpt-4o-mini",
  anthropic: "claude-haiku-4-5",
  groq: "openai/gpt-oss-120b",
  openrouter: "google/gemini-2.5-flash:free",
  custom: "deepseek-chat",
};

const PROVIDER_ESTIMATES = {
  gemini:
    "<strong>Google Gemini (Grátis):</strong> cerca de <strong>500 a 1.500 vídeos por dia</strong> no AI Studio gratuito (limite típico de ~250 mil tokens/min; em vídeos de 2h+ aguarde ~1 min entre gerações).",
  groq:
    "<strong>Groq (Grátis):</strong> cerca de <strong>3 a 10 vídeos longos/dia</strong> ou <strong>~25 vídeos curtos/dia</strong> (limite típico de ~100 mil tokens/dia no plano gratuito).",
  openrouter:
    "<strong>OpenRouter (:free):</strong> até <strong>50 vídeos por dia</strong> em contas sem recarga (ou <strong>1.000/dia</strong> se já tiver comprado $10 em créditos históricos), até 20 req/min.",
  openai:
    "<strong>OpenAI:</strong> não possui plano gratuito recorrente na API — o uso é descontado dos créditos pré-pagos conforme os tokens consumidos.",
  anthropic:
    "<strong>Anthropic (Claude):</strong> não possui plano gratuito recorrente na API — o uso é descontado dos créditos pré-pagos conforme os tokens consumidos.",
  custom:
    "<strong>Personalizado / Local:</strong> se usar <strong>Ollama ou LM Studio</strong> localmente, as gerações são <strong>ilimitadas</strong>. Para APIs externas compatíveis com OpenAI, depende da cota do provedor.",
};

const form = document.getElementById("optionsForm");
const providerSelect = document.getElementById("providerSelect");
const modelInput = document.getElementById("modelInput");
const customEndpointGroup = document.getElementById("customEndpointGroup");
const baseUrlInput = document.getElementById("baseUrlInput");
const apiKeyInput = document.getElementById("apiKeyInput");
const toggleVisibilityBtn = document.getElementById("toggleVisibilityBtn");
const clearBtn = document.getElementById("clearBtn");
const statusMessage = document.getElementById("statusMessage");
const selectedEstimate = document.getElementById("selectedEstimate");

let statusTimer = null;

function showStatus(text, type = "success") {
  clearTimeout(statusTimer);
  statusMessage.textContent = text;
  statusMessage.className = `status ${type}`;
  statusMessage.hidden = false;

  statusTimer = setTimeout(() => {
    statusMessage.hidden = true;
  }, 4000);
}

function updateProviderUI(resetModel = false) {
  const provider = providerSelect.value;
  const isCustom = provider === "custom";
  customEndpointGroup.hidden = !isCustom;
  baseUrlInput.required = isCustom;

  if (selectedEstimate) {
    selectedEstimate.innerHTML = PROVIDER_ESTIMATES[provider] || "";
  }

  if (resetModel || !modelInput.value.trim()) {
    modelInput.value = DEFAULT_MODELS[provider] || "";
  }
}

async function loadSavedConfig() {
  try {
    const result = await chrome.storage.local.get(Object.values(STORAGE_KEYS));
    const provider = result[STORAGE_KEYS.provider] || "gemini";
    providerSelect.value = DEFAULT_MODELS[provider] ? provider : "gemini";

    const savedKey = result[STORAGE_KEYS.apiKey] || result[STORAGE_KEYS.legacyGeminiKey] || "";
    apiKeyInput.value = savedKey;

    const savedModel = result[STORAGE_KEYS.model];
    modelInput.value =
      !savedModel ||
      (providerSelect.value === "anthropic" && savedModel === "claude-3-5-haiku-latest")
        ? DEFAULT_MODELS[providerSelect.value]
        : savedModel;
    baseUrlInput.value = result[STORAGE_KEYS.baseUrl] || "";

    updateProviderUI(false);
  } catch (error) {
    showStatus("Erro ao carregar as configurações salvas.", "error");
    console.error("MarcaTempo options load error:", error);
  }
}

providerSelect.addEventListener("change", () => {
  updateProviderUI(true);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const provider = providerSelect.value;
  const apiKey = apiKeyInput.value.trim();
  const model = modelInput.value.trim() || DEFAULT_MODELS[provider];
  const baseUrl = baseUrlInput.value.trim();

  if (provider !== "custom" && !apiKey) {
    showStatus("Por favor, insira uma chave de API válida.", "error");
    return;
  }

  if (provider === "custom" && !baseUrl) {
    showStatus("Informe a URL do endpoint personalizado.", "error");
    return;
  }

  try {
    const payload = {
      [STORAGE_KEYS.provider]: provider,
      [STORAGE_KEYS.apiKey]: apiKey,
      [STORAGE_KEYS.model]: model,
      [STORAGE_KEYS.baseUrl]: baseUrl,
    };

    if (provider === "gemini" && apiKey) {
      payload[STORAGE_KEYS.legacyGeminiKey] = apiKey;
    } else {
      await chrome.storage.local.remove([STORAGE_KEYS.legacyGeminiKey]);
    }

    await chrome.storage.local.set(payload);
    showStatus("Configurações e chave de API salvas com sucesso!", "success");
  } catch (error) {
    showStatus("Não foi possível salvar as configurações.", "error");
    console.error("MarcaTempo options save error:", error);
  }
});

clearBtn.addEventListener("click", async () => {
  try {
    await chrome.storage.local.remove(Object.values(STORAGE_KEYS));
    providerSelect.value = "gemini";
    modelInput.value = DEFAULT_MODELS.gemini;
    baseUrlInput.value = "";
    apiKeyInput.value = "";
    updateProviderUI(false);
    showStatus("Configurações e chave removidas com sucesso.", "success");
  } catch (error) {
    showStatus("Erro ao remover as configurações.", "error");
    console.error("MarcaTempo options clear error:", error);
  }
});

toggleVisibilityBtn.addEventListener("click", () => {
  const isPassword = apiKeyInput.type === "password";
  apiKeyInput.type = isPassword ? "text" : "password";
  toggleVisibilityBtn.textContent = isPassword ? "🙈" : "👁️";
});

document.addEventListener("DOMContentLoaded", loadSavedConfig);
