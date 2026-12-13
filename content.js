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

  function getVideoId() {
    return new URLSearchParams(window.location.search).get("v") || "";
  }

  function extractApiKeyFromHtml(html) {
    const match = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
    return match ? match[1] : null;
  }

  async function fetchInnertubePlayer(videoId, apiKey) {
    if (!videoId || !apiKey) return null;
    try {
      const res = await fetch(
        `https://www.youtube.com/youtubei/v1/player?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            videoId,
            context: {
              client: {
                clientName: "ANDROID",
                clientVersion: "20.10.38",
                hl: "pt",
                gl: "BR",
              },
            },
          }),
        }
      );
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async function fetchPlayerContext() {
    let playerResponse = null;
    let apiKey = null;

    // Busca o HTML atual da página para garantir dados atualizados mesmo após navegação SPA no YouTube
    try {
      const res = await fetch(window.location.href, { credentials: "include" });
      if (res.ok) {
        const html = await res.text();
        apiKey = extractApiKeyFromHtml(html);
        playerResponse =
          extractJsonObjectAfter(html, "ytInitialPlayerResponse =") ||
          extractJsonObjectAfter(html, "ytInitialPlayerResponse=");
      }
    } catch {
      // Ignora e tenta ler dos scripts da página
    }

    if (!playerResponse || !apiKey) {
      for (const script of document.scripts) {
        const content = script.textContent || "";
        if (!apiKey && content.includes("INNERTUBE_API_KEY")) {
          apiKey = extractApiKeyFromHtml(content);
        }
        if (!playerResponse && content.includes("ytInitialPlayerResponse")) {
          playerResponse =
            extractJsonObjectAfter(content, "ytInitialPlayerResponse =") ||
            extractJsonObjectAfter(content, "ytInitialPlayerResponse=");
        }
        if (playerResponse && apiKey) break;
      }
    }

    return { playerResponse, apiKey };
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

      const res = await fetch(url.toString(), { credentials: "include" });
      if (res.ok) {
        const raw = await res.text();
        if (raw && raw.trim().startsWith("{")) {
          const data = JSON.parse(raw);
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
      }
    } catch {
      // Tenta fallback XML abaixo
    }

    try {
      const res = await fetch(track.baseUrl, { credentials: "include" });
      if (!res.ok) return "";
      const xmlText = await res.text();
      if (!xmlText || !xmlText.trim()) return "";
      const doc = new DOMParser().parseFromString(xmlText, "text/xml");
      const nodes = Array.from(doc.querySelectorAll("text, p"));
      const lines = nodes
        .map((node) => {
          const startAttr = node.getAttribute("start");
          const tAttr = node.getAttribute("t");
          const start = startAttr
            ? parseFloat(startAttr)
            : tAttr
              ? parseFloat(tAttr) / 1000
              : 0;
          const text = (node.textContent || "").replace(/\s+/g, " ").trim();
          return text ? `[${formatTimestamp(start)}] ${text}` : "";
        })
        .filter(Boolean);
      return lines.join("\n");
    } catch {
      return "";
    }
  }

  function findTranscriptButton() {
    const bySelector = document.querySelector(
      'ytd-video-description-transcript-section-renderer button, button[aria-label*="transcrição" i], button[aria-label*="transcript" i]'
    );
    if (bySelector) return bySelector;

    const buttons = Array.from(document.querySelectorAll("button, tp-yt-paper-button"));
    return (
      buttons.find((btn) => {
        const label = (btn.textContent || btn.getAttribute("aria-label") || "")
          .trim()
          .toLowerCase();
        return (
          label.includes("mostrar transcrição") ||
          label.includes("show transcript")
        );
      }) || null
    );
  }

  function readTranscriptSegmentsFromDom() {
    const classicSegments = document.querySelectorAll("ytd-transcript-segment-renderer");
    if (classicSegments.length > 0) {
      const lines = [];
      classicSegments.forEach((seg) => {
        const time = seg.querySelector(".segment-timestamp")?.textContent?.trim();
        const text = seg.querySelector(".segment-text")?.textContent?.replace(/\s+/g, " ").trim();
        if (time && text) {
          lines.push(`[${time}] ${text}`);
        }
      });
      if (lines.length > 0) return lines.join("\n");
    }

    const modernSegments = document.querySelectorAll("transcript-segment-view-model");
    if (modernSegments.length > 0) {
      const lines = [];
      modernSegments.forEach((seg) => {
        const time = seg
          .querySelector('[class*="Timestamp" i], .ytwTranscriptSegmentViewModelTimestamp')
          ?.textContent?.trim();
        const text = seg
          .querySelector('yt-core-attributed-string, [class*="Text" i], span[role="text"]')
          ?.textContent?.replace(/\s+/g, " ")
          .trim();
        if (time && text) {
          lines.push(`[${time}] ${text}`);
        }
      });
      if (lines.length > 0) return lines.join("\n");
    }

    return "";
  }

  async function extractTranscriptFromDom() {
    let result = readTranscriptSegmentsFromDom();
    if (result) return result;

    let transcriptBtn = findTranscriptButton();
    if (!transcriptBtn) {
      const expandBtn = document.querySelector(
        "#description-inline-expander #expand, tp-yt-paper-button#expand"
      );
      if (expandBtn) {
        expandBtn.click();
        await sleep(600);
        transcriptBtn = findTranscriptButton();
      }
    }

    if (transcriptBtn) {
      transcriptBtn.click();
      await waitForElement(
        "ytd-transcript-segment-renderer, transcript-segment-view-model",
        7000
      );
      await sleep(400);
      result = readTranscriptSegmentsFromDom();
    }

    return result;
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

  function extractVideoContext(playerResponse, durationSeconds) {
    const details = playerResponse?.videoDetails || {};
    const microformat = playerResponse?.microformat?.playerMicroformatRenderer || {};
    const publishDate = microformat.publishDate || microformat.uploadDate || "";
    const parsedTime = publishDate ? Date.parse(publishDate) : NaN;
    const hoursSincePublish = Number.isFinite(parsedTime)
      ? Math.max(0, (Date.now() - parsedTime) / 3600000)
      : null;

    return {
      isLive: Boolean(details.isLive),
      isLiveContent: Boolean(details.isLiveContent),
      publishDate,
      hoursSincePublish,
      durationSeconds,
    };
  }

  async function handleExtractVideoData() {
    const { playerResponse, apiKey } = await fetchPlayerContext();
    const title = extractTitle(playerResponse);
    const description = extractDescription(playerResponse);

    const videoEl = document.querySelector("video");
    const durationSeconds =
      (videoEl && Number.isFinite(videoEl.duration) ? Math.floor(videoEl.duration) : 0) ||
      Number(playerResponse?.videoDetails?.lengthSeconds || 0);

    let activePlayer = playerResponse;
    let transcript = "";
    const webTracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (webTracks?.length) {
      transcript = await fetchTranscriptFromTracks(webTracks);
    }

    if (!transcript) {
      const androidPlayer = await fetchInnertubePlayer(getVideoId(), apiKey);
      if (androidPlayer) activePlayer = androidPlayer;
      const androidTracks = androidPlayer?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (androidTracks?.length) {
        transcript = await fetchTranscriptFromTracks(androidTracks);
      }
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
        context: extractVideoContext(activePlayer || playerResponse, durationSeconds),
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
