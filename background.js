const STORAGE_KEYS = [
  "llmProvider",
  "llmApiKey",
  "llmModel",
  "llmBaseUrl",
  "geminiApiKey",
];

const DEFAULT_MODELS = {
  gemini: "gemini-3.5-flash-lite",
  openai: "gpt-4o-mini",
  anthropic: "claude-haiku-4-5",
  groq: "openai/gpt-oss-120b",
  openrouter: "google/gemini-2.5-flash:free",
  custom: "deepseek-chat",
};

const OPENAI_COMPATIBLE_ENDPOINTS = {
  openai: "https://api.openai.com/v1/chat/completions",
  groq: "https://api.groq.com/openai/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
};

const MAX_TRANSCRIPT_CHARS = 120000;

function jobStorageKey(tabId) {
  return `job:${tabId}`;
}

async function getTabJobState(tabId) {
  if (!tabId || !chrome.storage?.session) return null;
  const key = jobStorageKey(tabId);
  const result = await chrome.storage.session.get(key).catch(() => ({}));
  return result[key] || null;
}

async function setTabJobState(tabId, patch) {
  if (!tabId || !chrome.storage?.session) return null;
  const key = jobStorageKey(tabId);
  const current = await getTabJobState(tabId);
  const next = {
    ...(current || { tabId }),
    ...patch,
    updatedAt: Date.now(),
  };
  await chrome.storage.session.set({ [key]: next }).catch(() => {});
  return next;
}

async function notifyPopup(tabId, step, state, text, extra = {}) {
  await setTabJobState(tabId, { step, state, text, ...extra });
  chrome.runtime
    .sendMessage({
      action: "STATUS_UPDATE",
      tabId,
      step,
      state,
      text,
      ...extra,
    })
    .catch(() => {
      // Popup pode estar fechado; ignora erro de entrega
    });
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

async function ensureContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { action: "PING" });
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"],
    });
  }
}

function truncateTranscript(transcript) {
  if (!transcript || transcript.length <= MAX_TRANSCRIPT_CHARS) {
    return transcript;
  }
  const lines = transcript.split("\n");
  const step = Math.ceil(lines.length / 2000);
  return lines.filter((_, idx) => idx % step === 0).join("\n").slice(0, MAX_TRANSCRIPT_CHARS);
}

function buildChapterPrompt(videoData) {
  const { title, description, durationSeconds, transcript } = videoData;
  const durationFormatted = durationSeconds > 0 ? formatDuration(durationSeconds) : "Desconhecida";
  const preparedTranscript = truncateTranscript(transcript);

  return [
    "Você é um assistente especialista em criar capítulos e marcações de tempo (timestamps) para audiobooks e vídeos longos do YouTube.",
    "Analise o título, a descrição e a transcrição com marcações de tempo abaixo e gere uma lista clara, precisa e bem estruturada de capítulos em português (pt-BR).",
    "",
    "Regras obrigatórias:",
    "1. O primeiro capítulo deve começar exatamente em 00:00 (ou 00:00:00 se o vídeo tiver 1 hora ou mais).",
    "2. Todos os timestamps devem estar em ordem cronológica crescente e NUNCA ultrapassar a duração total do vídeo.",
    "3. Use o formato padrão do YouTube: `MM:SS Título do Capítulo` (ou `HH:MM:SS Título do Capítulo`).",
    "4. Gere o MÁXIMO possível de marcações de tempo que façam sentido real: divida em capítulos e subtópicos detalhados a cada mudança de assunto, seção, capítulo de livro, exemplo ou tópico relevante, cobrindo TODO o vídeo do início ao fim sem resumir blocos longos em poucos itens.",
    "5. Crie títulos objetivos e fiéis ao conteúdo da transcrição, sem inventar partes inexistentes.",
    "6. Responda APENAS com o texto pronto para ser publicado como comentário no YouTube (pode incluir um cabeçalho curto como `📌 MarcaTempos:` na primeira linha).",
    "",
    `Título do vídeo: ${title || "Não informado"}`,
    `Duração total: ${durationFormatted}`,
    description ? `Descrição:\n${description.slice(0, 2000)}` : "",
    "",
    "Transcrição com marcações de tempo:",
    preparedTranscript,
  ]
    .filter(Boolean)
    .join("\n");
}

async function callGemini(apiKey, model, prompt) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 8192,
      },
    }),
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    const apiMessage = errBody?.error?.message || `HTTP ${response.status}`;
    throw new Error(`Erro na API do Gemini: ${apiMessage}`);
  }

  const data = await response.json();
  return data?.candidates?.[0]?.content?.parts
    ?.map((p) => p.text || "")
    .join("")
    .trim();
}

async function callAnthropic(apiKey, model, prompt) {
  const resolvedModel =
    model === "claude-3-5-haiku-latest" ? DEFAULT_MODELS.anthropic : model;
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: resolvedModel,
      max_tokens: 8192,
      temperature: 0.3,
      messages: [{ role: "user", content: prompt }],
    }),
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    const apiMessage = errBody?.error?.message || `HTTP ${response.status}`;
    throw new Error(`Erro na API da Anthropic: ${apiMessage}`);
  }

  const data = await response.json();
  return data?.content
    ?.filter((block) => block.type === "text")
    .map((block) => block.text || "")
    .join("")
    .trim();
}

async function callOpenAICompatible(endpoint, apiKey, model, prompt) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.3,
      max_tokens: 8192,
      messages: [{ role: "user", content: prompt }],
    }),
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    const apiMessage = errBody?.error?.message || errBody?.message || `HTTP ${response.status}`;
    throw new Error(`Erro na API da LLM: ${apiMessage}`);
  }

  const data = await response.json();
  return data?.choices?.[0]?.message?.content?.trim();
}

async function generateChaptersWithLLM(config, videoData) {
  const { provider, apiKey, model, baseUrl } = config;
  const prompt = buildChapterPrompt(videoData);

  let text = "";
  if (provider === "gemini") {
    text = await callGemini(apiKey, model, prompt);
  } else if (provider === "anthropic") {
    text = await callAnthropic(apiKey, model, prompt);
  } else {
    const endpoint =
      provider === "custom" ? baseUrl : OPENAI_COMPATIBLE_ENDPOINTS[provider];
    if (!endpoint) {
      throw new Error("URL do endpoint da LLM não configurada.");
    }
    text = await callOpenAICompatible(endpoint, apiKey, model, prompt);
  }

  if (!text) {
    throw new Error("A IA não retornou capítulos válidos.");
  }

  return text;
}

async function publishChaptersToTab(tabId, chapters) {
  if (!chapters || !chapters.trim()) {
    const error = "Nenhum capítulo para publicar.";
    await notifyPopup(tabId, "comment", "error", error, { chapters: chapters || "" });
    return { ok: false, step: "comment", error, chapters: chapters || "" };
  }

  await notifyPopup(tabId, "comment", "loading", "Publicando comentário no YouTube...", {
    chapters,
  });
  await ensureContentScript(tabId);

  const commentRes = await chrome.tabs.sendMessage(tabId, {
    action: "POST_COMMENT",
    commentText: chapters,
  });

  if (!commentRes?.ok) {
    const error = commentRes?.error || "Não foi possível publicar o comentário.";
    await notifyPopup(tabId, "comment", "error", error, { chapters });
    return {
      ok: false,
      step: "comment",
      error,
      chapters,
    };
  }

  await notifyPopup(tabId, "done", "success", "Concluído!", { chapters });
  return {
    ok: true,
    chapters,
  };
}

function buildMissingTranscriptMessage(videoData) {
  const ctx = videoData?.context || {};
  const duration = Number(ctx.durationSeconds || videoData?.durationSeconds || 0);
  const hours = typeof ctx.hoursSincePublish === "number" ? ctx.hoursSincePublish : null;

  if (ctx.isLive) {
    return "Este vídeo ainda está ao vivo. As legendas costumam ficar disponíveis apenas após o encerramento e processamento da live pelo YouTube.";
  }

  if (ctx.isLiveContent && (hours === null || hours <= 48)) {
    return "Live recente sem transcrição ainda. O YouTube pode levar de 15 min a algumas horas para gerar as legendas automáticas — tente novamente mais tarde.";
  }

  if (hours !== null && hours <= 24) {
    if (duration >= 1800) {
      return "Vídeo longo publicado recentemente e ainda sem legendas. O YouTube pode levar ~30 a 60 min (ou mais) para processar a transcrição — tente novamente depois.";
    }
    return "Vídeo publicado recentemente e ainda sem legendas. O YouTube costuma gerar legendas automáticas em ~5 a 15 min — tente novamente em breve.";
  }

  return "Este vídeo não possui transcrição/legendas disponíveis no YouTube (pode estar sem falas, em idioma não suportado ou com legendas desativadas).";
}

async function runChapterPipeline(tabId, options = {}) {
  const { autoPublish = true, videoUrl = "", videoTitle = "" } = options;

  await setTabJobState(tabId, {
    tabId,
    videoUrl,
    videoTitle,
    autoPublish,
    chapters: "",
  });

  const storage = await chrome.storage.local.get(STORAGE_KEYS);
  const provider = storage.llmProvider || "gemini";
  const apiKey = (storage.llmApiKey || storage.geminiApiKey || "").trim();
  const model = (storage.llmModel || DEFAULT_MODELS[provider] || "").trim();
  const baseUrl = (storage.llmBaseUrl || "").trim();

  if (provider !== "custom" && !apiKey) {
    const error = "Chave de API não configurada. Abra as configurações (⚙️).";
    await notifyPopup(tabId, "extract", "error", error);
    return { ok: false, step: "extract", error };
  }

  if (provider === "custom" && !baseUrl) {
    const error = "URL do endpoint personalizado não configurada. Abra as configurações (⚙️).";
    await notifyPopup(tabId, "extract", "error", error);
    return { ok: false, step: "extract", error };
  }

  await notifyPopup(tabId, "extract", "loading", "Extraindo transcrição do vídeo...");
  await ensureContentScript(tabId);

  const extractRes = await chrome.tabs.sendMessage(tabId, {
    action: "EXTRACT_VIDEO_DATA",
  });

  if (!extractRes?.ok || !extractRes.data) {
    const error = extractRes?.error || "Falha ao extrair os dados do vídeo.";
    await notifyPopup(tabId, "extract", "error", error);
    return { ok: false, step: "extract", error };
  }

  if (!extractRes.data.transcript) {
    const error = buildMissingTranscriptMessage(extractRes.data);
    await notifyPopup(tabId, "extract", "error", error);
    return { ok: false, step: "extract", error };
  }

  await notifyPopup(tabId, "generate", "loading", "Gerando capítulos com IA...");
  let chapters;
  try {
    chapters = await generateChaptersWithLLM(
      { provider, apiKey, model, baseUrl },
      extractRes.data
    );
  } catch (error) {
    const errMsg = error.message || "Erro ao gerar capítulos com a IA.";
    await notifyPopup(tabId, "generate", "error", errMsg);
    return { ok: false, step: "generate", error: errMsg };
  }

  if (!autoPublish) {
    await notifyPopup(tabId, "generate", "ready", "Capítulos prontos para revisão!", {
      chapters,
    });
    return {
      ok: true,
      pendingPublish: true,
      chapters,
    };
  }

  return publishChaptersToTab(tabId, chapters);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.action === "START_CHAPTER_GENERATION") {
    runChapterPipeline(message.tabId, {
      autoPublish: message.autoPublish !== false,
      videoUrl: message.videoUrl || "",
      videoTitle: message.videoTitle || "",
    })
      .then(sendResponse)
      .catch(async (error) => {
        console.error("MarcaTempo pipeline error:", error);
        const errMsg = error?.message || "Erro inesperado ao processar o vídeo.";
        await notifyPopup(message.tabId, "extract", "error", errMsg);
        sendResponse({
          ok: false,
          step: "extract",
          error: errMsg,
        });
      });
    return true;
  }

  if (message?.action === "PUBLISH_CHAPTERS") {
    publishChaptersToTab(message.tabId, message.chapters)
      .then(sendResponse)
      .catch(async (error) => {
        console.error("MarcaTempo publish error:", error);
        const errMsg = error?.message || "Erro inesperado ao publicar o comentário.";
        await notifyPopup(message.tabId, "comment", "error", errMsg, {
          chapters: message.chapters || "",
        });
        sendResponse({
          ok: false,
          step: "comment",
          error: errMsg,
          chapters: message.chapters || "",
        });
      });
    return true;
  }

  if (message?.action === "GET_JOB_STATE") {
    getTabJobState(message.tabId)
      .then((job) => sendResponse({ ok: true, job }))
      .catch(() => sendResponse({ ok: false, job: null }));
    return true;
  }

  return false;
});
