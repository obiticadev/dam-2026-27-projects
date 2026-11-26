"use strict";

document.addEventListener("DOMContentLoaded", () => {
  const enabledToggle = document.getElementById("enabledToggle");
  const apiKeyInput = document.getElementById("apiKeyInput");
  const toggleVisibilityBtn = document.getElementById("toggleVisibilityBtn");
  const saveBtn = document.getElementById("saveBtn");
  const testBtn = document.getElementById("testBtn");
  const clearCacheBtn = document.getElementById("clearCacheBtn");
  const statusMsg = document.getElementById("statusMsg");
  const debugBox = document.getElementById("debugBox");
  const shortcutHint = document.getElementById("shortcutHint");

  chrome.commands.getAll((commands) => {
    if (chrome.runtime.lastError) return;
    const shortcut = commands.find((command) => command.name === "scan-question")?.shortcut;
    shortcutHint.textContent = shortcut ? `Atajo: ${shortcut}` :
      "Sin atajo asignado. Configúralo en la página de atajos de extensiones.";
  });

  function setStatus(text, isError = false) {
    statusMsg.textContent = text;
    statusMsg.classList.toggle("error", isError);
  }

  function renderDebugInfo(info) {
    if (!info) {
      debugBox.textContent = "Sin escaneos recientes.";
      return;
    }
    if (!info.ok && info.error) {
      debugBox.textContent = `[${info.time || ""}] Error: ${info.error}`;
      return;
    }
    if (!Array.isArray(info.correct)) {
      debugBox.textContent = "Sin escaneos recientes.";
      return;
    }
    const positions = [...info.correct].sort((a, b) => a - b).map((index) => index + 1).join(", ");
    const source = info.source === "capture" ? "Captura" : "Texto";
    const usage = info.usage;
    const cost = info.cached ? " · Caché" : info.shared ? " · Consulta compartida" :
      usage?.total != null ? ` · ${usage.total} tokens` : "";
    debugBox.textContent = `[${info.time || ""}] ${source} · Correctas: ${positions}${cost}`;
    debugBox.title = usage ?
      `Entrada: ${usage.input ?? "—"} · Salida: ${usage.output ?? "—"} · Razonamiento: ${usage.thinking ?? "—"}` : "";
  }

  chrome.storage.local.get(
    { enabled: true, geminiApiKey: "", lastDebugInfo: null },
    (items) => {
      if (chrome.runtime.lastError) {
        setStatus("No se pudo cargar la configuración. Vuelve a abrir la extensión.", true);
        return;
      }
      enabledToggle.checked = Boolean(items.enabled);
      apiKeyInput.value = items.geminiApiKey || "";
      renderDebugInfo(items.lastDebugInfo);
    }
  );

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.lastDebugInfo) {
      debugBox.removeAttribute("title");
      renderDebugInfo(changes.lastDebugInfo.newValue);
    }
  });

  enabledToggle.addEventListener("change", () => {
    const enabled = enabledToggle.checked;
    chrome.storage.local.set({ enabled }, () => {
      if (chrome.runtime.lastError) {
        enabledToggle.checked = !enabled;
        setStatus("No se pudo cambiar el estado del asistente.", true);
        return;
      }
      setStatus(enabled ? "Asistente activado." : "Asistente en pausa.");
    });
  });

  toggleVisibilityBtn.addEventListener("click", () => {
    const showing = apiKeyInput.type === "text";
    apiKeyInput.type = showing ? "password" : "text";
    toggleVisibilityBtn.textContent = showing ? "Ver" : "Ocultar";
  });

  saveBtn.addEventListener("click", () => {
    const geminiApiKey = apiKeyInput.value.trim();
    const enabled = enabledToggle.checked;

    if (!geminiApiKey) {
      setStatus("Introduce una API key válida.", true);
      return;
    }

    chrome.storage.local.set({ geminiApiKey, enabled }, () => {
      if (chrome.runtime.lastError) {
        setStatus("No se pudo guardar la configuración.", true);
        return;
      }
      setStatus("Configuración guardada.");
    });
  });

  testBtn.addEventListener("click", () => {
    testBtn.disabled = true;
    setStatus("Probando la generación con Gemini...");
    chrome.runtime.sendMessage({ type: "TEST_API_KEY" }, (response) => {
      testBtn.disabled = false;
      if (chrome.runtime.lastError) {
        setStatus("Error interno del service worker.", true);
        return;
      }
      if (response?.ok) {
        const modelInfo = response.model ? ` [${response.model}]` : "";
        setStatus(`Generación correcta${modelInfo}.`);
      } else {
        setStatus(`Error: ${response?.error || "desconocido"}`, true);
      }
    });
  });

  clearCacheBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "CLEAR_CACHE" }, (response) => {
      if (chrome.runtime.lastError || !response?.ok) {
        setStatus("No se pudo limpiar la caché.", true);
        return;
      }
      setStatus("Caché de la sesión limpiada.");
    });
  });
});
