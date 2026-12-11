const STORAGE_KEY = "geminiApiKey";

const form = document.getElementById("optionsForm");
const apiKeyInput = document.getElementById("apiKeyInput");
const toggleVisibilityBtn = document.getElementById("toggleVisibilityBtn");
const clearBtn = document.getElementById("clearBtn");
const statusMessage = document.getElementById("statusMessage");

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

async function loadSavedKey() {
  try {
    const result = await chrome.storage.local.get([STORAGE_KEY]);
    if (result[STORAGE_KEY]) {
      apiKeyInput.value = result[STORAGE_KEY];
    }
  } catch (error) {
    showStatus("Erro ao carregar a chave salva.", "error");
    console.error("MarcaTempo options load error:", error);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const apiKey = apiKeyInput.value.trim();

  if (!apiKey) {
    showStatus("Por favor, insira uma chave de API válida.", "error");
    return;
  }

  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: apiKey });
    showStatus("Chave de API salva com sucesso!", "success");
  } catch (error) {
    showStatus("Não foi possível salvar a chave de API.", "error");
    console.error("MarcaTempo options save error:", error);
  }
});

clearBtn.addEventListener("click", async () => {
  try {
    await chrome.storage.local.remove([STORAGE_KEY]);
    apiKeyInput.value = "";
    showStatus("Chave de API removida com sucesso.", "success");
  } catch (error) {
    showStatus("Erro ao remover a chave de API.", "error");
    console.error("MarcaTempo options clear error:", error);
  }
});

toggleVisibilityBtn.addEventListener("click", () => {
  const isPassword = apiKeyInput.type === "password";
  apiKeyInput.type = isPassword ? "text" : "password";
  toggleVisibilityBtn.textContent = isPassword ? "🙈" : "👁️";
});

document.addEventListener("DOMContentLoaded", loadSavedKey);
