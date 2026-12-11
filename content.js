(() => {
  if (window.__marcaTempoLoaded) return;
  window.__marcaTempoLoaded = true;

  function formatTimestamp(totalSeconds) {
    const secs = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(secs / 3600);
    const minutes = Math.floor((secs % 3600) / 60);
    const seconds = secs % 60;

    const mm = String(minutes).padStart(2, "0");
    const ss = String(seconds).padStart(2, "0");

    if (hours > 0) {
      const hh = String(hours).padStart(2, "0");
      return `${hh}:${mm}:${ss}`;
    }
    return `${mm}:${ss}`;
  }

  function waitForElement(selector, timeoutMs = 8000) {
    return new Promise((resolve) => {
      const existing = document.querySelector(selector);
      if (existing) {
        resolve(existing);
        return;
      }

      const observer = new MutationObserver(() => {
        const el = document.querySelector(selector);
        if (el) {
          observer.disconnect();
          clearTimeout(timer);
          resolve(el);
        }
      });

      observer.observe(document.body, { childList: true, subtree: true });

      const timer = setTimeout(() => {
        observer.disconnect();
        resolve(null);
      }, timeoutMs);
    });
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function extractJsonObjectAfter(text, marker) {
    const idx = text.indexOf(marker);
    if (idx === -1) return null;

    const start = text.indexOf("{", idx + marker.length);
    if (start === -1) return null;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
      } else {
        if (ch === '"') {
          inString = true;
        } else if (ch === "{") {
          depth++;
        } else if (ch === "}") {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(text.slice(start, i + 1));
            } catch {
              return null;
            }
          }
        }
      }
    }
    return null;
  }

  async function fetchPlayerResponse() {
    // Busca o HTML atual da página para garantir dados atualizados mesmo após navegação SPA no YouTube
    try {
      const res = await fetch(window.location.href, { credentials: "include" });
      if (res.ok) {
        const html = await res.text();
        const parsed = extractJsonObjectAfter(html, "ytInitialPlayerResponse =");
        if (parsed) return parsed;
      }
    } catch {
      // Ignora e tenta ler dos scripts da página
    }

    for (const script of document.scripts) {
      if (script.textContent && script.textContent.includes("ytInitialPlayerResponse =")) {
        const parsed = extractJsonObjectAfter(script.textContent, "ytInitialPlayerResponse =");
        if (parsed) return parsed;
      }
    }

    return null;
  }

  function pickCaptionTrack(tracks) {
    if (!Array.isArray(tracks) || tracks.length === 0) return null;

    const preferredLangs = ["pt-BR", "pt", "en"];
    for (const lang of preferredLangs) {
      const exact = tracks.find(
        (t) => t.languageCode?.toLowerCase() === lang.toLowerCase() && t.kind !== "asr"
      );
      if (exact) return exact;
    }

    for (const lang of preferredLangs) {
      const anyMatch = tracks.find((t) =>
        t.languageCode?.toLowerCase().startsWith(lang.toLowerCase().split("-")[0])
      );
      if (anyMatch) return anyMatch;
    }

    return tracks[0];
  }

  async function fetchTranscriptFromTracks(tracks) {
    const track = pickCaptionTrack(tracks);
    if (!track || !track.baseUrl) return "";

    try {
      const url = new URL(track.baseUrl);
      url.searchParams.set("fmt", "json3");

      const res = await fetch(url.toString());
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.events)) {
          const lines = [];
          for (const ev of data.events) {
            if (!Array.isArray(ev.segs)) continue;
            const text = ev.segs
              .map((s) => s.utf8 || "")
              .join("")
              .replace(/\s+/g, " ")
              .trim();
            if (!text) continue;
            const startSec = (ev.tStartMs || 0) / 1000;
            lines.push(`[${formatTimestamp(startSec)}] ${text}`);
          }
          if (lines.length > 0) return lines.join("\n");
        }
      }
    } catch {
      // Tenta fallback XML abaixo
    }

    try {
      const res = await fetch(track.baseUrl);
      if (!res.ok) return "";
      const xmlText = await res.text();
      const doc = new DOMParser().parseFromString(xmlText, "text/xml");
      const nodes = Array.from(doc.querySelectorAll("text"));
      const lines = nodes
        .map((node) => {
          const start = parseFloat(node.getAttribute("start") || "0");
          const text = (node.textContent || "").replace(/\s+/g, " ").trim();
          return text ? `[${formatTimestamp(start)}] ${text}` : "";
        })
        .filter(Boolean);
      return lines.join("\n");
    } catch {
      return "";
    }
  }

  async function extractTranscriptFromDom() {
    let segments = document.querySelectorAll("ytd-transcript-segment-renderer");
    if (segments.length === 0) {
      const transcriptBtn = document.querySelector(
        'ytd-video-description-transcript-section-renderer button, button[aria-label*="transcrição" i], button[aria-label*="transcript" i]'
      );
      if (transcriptBtn) {
        transcriptBtn.click();
        await waitForElement("ytd-transcript-segment-renderer", 5000);
        segments = document.querySelectorAll("ytd-transcript-segment-renderer");
      }
    }

    if (segments.length === 0) return "";

    const lines = [];
    segments.forEach((seg) => {
      const time = seg.querySelector(".segment-timestamp")?.textContent?.trim();
      const text = seg.querySelector(".segment-text")?.textContent?.replace(/\s+/g, " ").trim();
      if (time && text) {
        lines.push(`[${time}] ${text}`);
      }
    });

    return lines.join("\n");
  }

  function extractTitle(playerResponse) {
    const domTitle =
      document.querySelector("h1.ytd-watch-metadata yt-formatted-string")?.textContent?.trim() ||
      document.querySelector("#title h1")?.textContent?.trim();
    if (domTitle) return domTitle;

    if (playerResponse?.videoDetails?.title) {
      return playerResponse.videoDetails.title;
    }

    return document.title.replace(/ - YouTube$/, "").trim();
  }

  function extractDescription(playerResponse) {
    const domDesc =
      document
        .querySelector("#description-inline-expander yt-attributed-string")
        ?.textContent?.trim() ||
      document.querySelector("#description .content")?.textContent?.trim();
    if (domDesc) return domDesc;

    return playerResponse?.videoDetails?.shortDescription || "";
  }

  async function handleExtractVideoData() {
    const playerResponse = await fetchPlayerResponse();
    const title = extractTitle(playerResponse);
    const description = extractDescription(playerResponse);

    const videoEl = document.querySelector("video");
    const durationSeconds =
      (videoEl && Number.isFinite(videoEl.duration) ? Math.floor(videoEl.duration) : 0) ||
      Number(playerResponse?.videoDetails?.lengthSeconds || 0);

    let transcript = "";
    const tracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (tracks?.length) {
      transcript = await fetchTranscriptFromTracks(tracks);
    }

    if (!transcript) {
      transcript = await extractTranscriptFromDom();
    }

    return {
      ok: true,
      data: {
        title,
        description,
        durationSeconds,
        transcript,
      },
    };
  }

  async function handlePostComment(commentText) {
    const commentsSection = document.querySelector("#comments");
    if (!commentsSection) {
      return {
        ok: false,
        error: "Seção de comentários não encontrada nesta página.",
      };
    }

    commentsSection.scrollIntoView({ behavior: "smooth", block: "center" });

    const placeholder = await waitForElement(
      "#simplebox-placeholder, #placeholder-area",
      8000
    );
    if (!placeholder) {
      return {
        ok: false,
        error:
          "Caixa de comentários indisponível. Verifique se os comentários estão ativados e se você está logado.",
      };
    }

    placeholder.click();

    const editable = await waitForElement(
      "ytd-commentbox #contenteditable-root, #contenteditable-root",
      6000
    );
    if (!editable) {
      return {
        ok: false,
        error:
          "Não foi possível abrir o campo de comentário. Faça login no YouTube para comentar.",
      };
    }

    editable.focus();
    editable.innerText = commentText;
    editable.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: true }));
    editable.dispatchEvent(new Event("change", { bubbles: true }));

    await sleep(400);

    const submitButton = await waitForElement(
      "ytd-commentbox #submit-button button, #submit-button button",
      5000
    );

    if (!submitButton || submitButton.disabled || submitButton.getAttribute("aria-disabled") === "true") {
      return {
        ok: false,
        error:
          "O comentário foi preenchido, mas o botão de enviar não ficou habilitado.",
      };
    }

    submitButton.click();
    await sleep(1200);

    return { ok: true };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.action === "PING") {
      sendResponse({ ok: true });
      return false;
    }

    if (message?.action === "EXTRACT_VIDEO_DATA") {
      handleExtractVideoData()
        .then(sendResponse)
        .catch((err) => {
          console.error("MarcaTempo extract error:", err);
          sendResponse({
            ok: false,
            error: "Erro ao extrair os dados e a transcrição do vídeo.",
          });
        });
      return true;
    }

    if (message?.action === "POST_COMMENT") {
      handlePostComment(message.commentText)
        .then(sendResponse)
        .catch((err) => {
          console.error("MarcaTempo comment error:", err);
          sendResponse({
            ok: false,
            error: "Erro ao publicar o comentário no YouTube.",
          });
        });
      return true;
    }

    return false;
  });
})();
