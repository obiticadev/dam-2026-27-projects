(() => {
  "use strict";

  if (globalThis.quizAssistantPage) return;

  const GROUP = "fieldset, [role='radiogroup'], [role='group']";
  const CONTROL = "input[type='radio'], input[type='checkbox'], [role='radio'], [role='checkbox']";
  const BUTTON = "button, [role='button']";
  const MEDIA = "img, canvas, svg, video, iframe, object, embed, math, mjx-container, .katex";
  let indicator;
  let indicatorState = "idle";
  let hideTimer;
  let snapshot;
  let observer;
  let sequence = 0;

  function visible(element) {
    return element && !element.closest("[aria-hidden='true']") &&
      element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible";
  }

  function text(element) {
    return visible(element) ? (element.innerText || "").replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "") : "";
  }

  function linkedLabels(element) {
    const ids = (element.getAttribute("aria-labelledby") || "").trim().split(/\s+/);
    return ids.map((id) => document.getElementById(id)).filter(visible);
  }

  function accessibleText(element, labels) {
    return labels.map(text).filter(Boolean).join(" ") || element.getAttribute("aria-label") || "";
  }

  function hasMedia(element) {
    if (!element) return false;
    const media = [...element.querySelectorAll(MEDIA)];
    if (element.matches(MEDIA)) media.push(element);
    if (media.some(visible)) return true;
    return [element, ...element.querySelectorAll("*")].some((item) => visible(item) &&
      [null, "::before", "::after"].some((pseudo) => {
        const style = getComputedStyle(item, pseudo);
        return style.backgroundImage !== "none" || /url\(/i.test(style.content || "");
      }));
  }

  function fingerprint(element) {
    // Incluye recursos que pueden cambiar sin modificar los atributos del DOM.
    return JSON.stringify([location.href, [element, ...externalLabels(element)].map((label) => [label.outerHTML,
      [...label.querySelectorAll("img")].map((image) => image.currentSrc),
      [label, ...label.querySelectorAll("*")].map((item) =>
        [null, "::before", "::after"].map((pseudo) => {
          const style = getComputedStyle(item, pseudo);
          return [style.backgroundImage, style.content, style.display, style.visibility];
        }))])]);
  }

  function externalLabels(element) {
    return [...new Set([element, ...element.querySelectorAll(CONTROL)].flatMap((item) =>
      [...linkedLabels(item), ...Array.from(item.labels || [])]))]
      .filter((label) => !element.contains(label) && visible(label));
  }

  function regionBounds(region, element) {
    const rects = [region, ...externalLabels(element)].map((item) => item.getBoundingClientRect());
    return {
      left: Math.min(...rects.map((rect) => rect.left)), top: Math.min(...rects.map((rect) => rect.top)),
      right: Math.max(...rects.map((rect) => rect.right)), bottom: Math.max(...rects.map((rect) => rect.bottom)),
    };
  }

  function questionIdentity(element, buttonGroup) {
    // Una vez resuelta, marcar una opción o cambiar sus clases no es otra pregunta.
    if (buttonGroup) {
      const question = readButtonQuestion(buttonGroup);
      return JSON.stringify([location.href, question?.question, question?.options]);
    }
    const heading = element.querySelector(element.matches(".que") ? ".qtext" : ":scope > legend");
    const choices = getChoices(element.matches(".que") ? element.querySelector(".answer") || element : element);
    const media = [element, ...externalLabels(element)].flatMap((label) =>
      [label, ...label.querySelectorAll("*")].filter(visible).flatMap((item) => {
        const sources = [];
        if (item.matches(MEDIA)) sources.push([item.localName,
          item.currentSrc || item.getAttribute("src") || item.outerHTML]);
        for (const pseudo of [null, "::before", "::after"]) {
          const style = getComputedStyle(item, pseudo);
          if (style.backgroundImage !== "none" || /url\(/i.test(style.content || "")) {
            sources.push([style.backgroundImage, style.content]);
          }
        }
        return sources;
      }));
    return JSON.stringify([location.href, element.id,
      accessibleText(element, heading ? [heading] : linkedLabels(element)), choices.map((choice) => choice.text), media]);
  }

  function validateQuestion(token, checkBounds = false) {
    if (!snapshot || snapshot.token !== token || !snapshot.element.isConnected) return false;
    const persistent = indicatorState === "result" || indicatorState === "error";
    if (snapshot.viewport) {
      return window.innerWidth === snapshot.bounds.width && window.innerHeight === snapshot.bounds.height &&
        window.scrollX === snapshot.scrollX && window.scrollY === snapshot.scrollY &&
        location.href === snapshot.url && snapshot.element.innerText === snapshot.visibleText;
    }
    if (persistent ? questionIdentity(snapshot.element, snapshot.buttonGroup) !== snapshot.identity :
        fingerprint(snapshot.element) !== snapshot.fingerprint) return false;
    if (!checkBounds) return true;
    const rect = regionBounds(snapshot.region, snapshot.element);
    return window.innerWidth === snapshot.bounds.width && window.innerHeight === snapshot.bounds.height &&
      ["left", "top", "right", "bottom"].every((key) => Math.abs(rect[key] - snapshot.bounds[key]) < 0.5);
  }

  function requiresStableBounds() {
    // El recorte debe permanecer inmóvil durante el análisis, no después.
    return snapshot?.source === "capture" && indicatorState !== "result" && indicatorState !== "error";
  }

  function rememberQuestion(selected, region, result, { buttonGroup, viewport = false } = {}) {
    const rect = viewport ? result.bounds : regionBounds(region, selected);
    const token = ++sequence;
    snapshot = {
      token, source: result.source, element: selected, region, buttonGroup, viewport,
      ...(viewport ? { url: location.href, visibleText: selected.innerText, scrollX: window.scrollX, scrollY: window.scrollY } :
        { fingerprint: fingerprint(selected), identity: questionIdentity(selected, buttonGroup) }),
      bounds: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
        width: window.innerWidth, height: window.innerHeight },
    };
    observer = new MutationObserver(() => {
      if (!validateQuestion(token, requiresStableBounds())) {
        // Retira también un resultado ya mostrado cuando cambia la pregunta.
        showIndicator("idle");
      }
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => showIndicator("idle"), 25000);
    return { ...result, token };
  }

  function getChoices(answer) {
    return [...answer.querySelectorAll(CONTROL)].flatMap((control) => {
      if (answer.contains(control.parentElement.closest(CONTROL))) return [];
      const row = control.closest(".que .answer .r0, .que .answer .r1");
      const label = row?.querySelector("[data-region='answer-label'], .flex-fill") ||
        Array.from(control.labels || []).find(visible) || row || control;
      const linked = linkedLabels(control);
      if (!visible(label) && !visible(control) && !linked.length) return [];
      return [{ text: text(label) || accessibleText(control, linked), media: hasMedia(label) || linked.some(hasMedia) }];
    });
  }

  function readButtonQuestion(group, buttons = [...group.querySelectorAll(BUTTON)].filter(visible)) {
    if (buttons.length !== 4) return null;
    const options = buttons.map((button, index) => {
      const option = text(button).trim().match(/^([A-D])\.\s*([\s\S]+)$/);
      return option?.[1] === "ABCD"[index] ? option[2].trim() : "";
    });
    if (!options.every(Boolean)) return null;

    const firstOption = [...group.children].find((item) => item.contains(buttons[0]));
    const heading = firstOption?.previousElementSibling || group.previousElementSibling;
    const question = text(heading).trim();
    if (!question.endsWith("?") || heading.matches(BUTTON) || heading.querySelector(BUTTON)) return null;
    return { heading, question, options, buttons };
  }

  function buttonQuestionGroups() {
    // shortcut: exige botones A–D y un enunciado contiguo; amplía el patrón con HTML de ejemplo.
    return [...document.querySelectorAll(BUTTON)].filter((button) => /^A\./.test(text(button).trim()))
      .flatMap((button) => {
        for (let group = button.parentElement; group && group !== document.body; group = group.parentElement) {
          const buttons = [...group.querySelectorAll(BUTTON)].filter(visible);
          if (buttons.length < 4) continue;
          return readButtonQuestion(group, buttons) ? [group] : [];
        }
        return [];
      });
  }

  function readQuestion() {
    showIndicator("idle");
    const width = window.innerWidth;
    const height = window.innerHeight;
    const candidates = [...document.querySelectorAll(`.que, ${GROUP}`)].filter((block) => {
      if (!visible(block)) return false;
      if (block.matches(".que")) return Boolean(block.querySelector(".qtext"));
      if (block.closest(".que")) return false;
      return getChoices(block).length >= 2;
    });
    const groups = candidates.filter((block) => {
      const nested = candidates.filter((other) => block !== other && block.contains(other));
      return nested.length === 0 || (nested.length === 1 && block.matches("fieldset") &&
        block.querySelector(":scope > legend"));
    });
    const questions = groups.filter((block) => !groups.some((other) => other !== block && other.contains(block)));
    const isInView = (block) => {
      const rect = block.getBoundingClientRect();
      return rect.right > 0 && rect.bottom > 0 && rect.left < width && rect.top < height;
    };
    const semanticQuestions = questions.filter(isInView);
    const useButtons = semanticQuestions.length === 0;
    const inView = useButtons ? buttonQuestionGroups().filter(isInView) : semanticQuestions;
    const selected = inView.find((block) => block.matches(`${block.localName}:hover`)) ||
      (inView.length === 1 ? inView[0] : null);
    if (!selected) {
      return inView.length > 1 ?
        { error: "Hay varias preguntas visibles. Coloca el cursor sobre la que quieras analizar." } :
        rememberViewport();
    }

    if (useButtons) {
      const { heading, question, options, buttons } = readButtonQuestion(selected);
      if ([heading, ...buttons].some(hasMedia)) {
        return rememberViewport();
      }
      return rememberQuestion(heading.parentElement, selected, { source: "text", question, options }, { buttonGroup: selected });
    }

    const heading = selected.querySelector(selected.matches(".que") ? ".qtext" : ":scope > legend");
    const linked = heading ? [heading] : linkedLabels(selected);
    const question = accessibleText(selected, linked);
    const choices = getChoices(selected.matches(".que") ? selected.querySelector(".answer") || selected : selected);
    if (choices.length && choices.length !== 4) {
      return { error: "Esta extensión requiere una pregunta con exactamente cuatro opciones." };
    }
    const images = [selected, ...externalLabels(selected)].flatMap((element) =>
      [...element.querySelectorAll("img"), ...(element.matches("img") ? [element] : [])]);
    if (images.some((image) => visible(image) && (!image.complete || !image.naturalWidth))) {
      return { error: "Hay imágenes sin cargar en la pregunta. Espera a que se carguen o recarga la página." };
    }
    if (choices.length === 4 && question.trim() && !hasMedia(selected) && !linked.some(hasMedia) &&
        choices.every((choice) => choice.text.trim() && !choice.media)) {
      return rememberQuestion(selected, selected, { source: "text", question, options: choices.map((choice) => choice.text) });
    }

    const region = selected.querySelector(":scope > .content > .formulation") || selected;
    const { left, top, right, bottom } = regionBounds(region, selected);
    if (left < 0 || top < 0 || right > width || bottom > height) {
      return rememberViewport();
    }
    return rememberQuestion(selected, region, { source: "capture", bounds: { left, top, right, bottom, width, height } });
  }

  function rememberViewport() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const bounds = { left: 0, top: 0, right: width, bottom: height, width, height };
    return rememberQuestion(document.body || document.documentElement, null, { source: "capture", bounds }, { viewport: true });
  }

  function makeIndicator() {
    const host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = [
      "all: initial", "position: fixed", "top: 0", "left: 0", "display: block",
      "width: 30px", "height: 12px", "pointer-events: none", "z-index: 2147483647",
    ].join(" !important; ") + " !important;";
    const shadow = host.attachShadow({ mode: "closed" });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 30 12");
    svg.setAttribute("width", "30");
    svg.setAttribute("height", "12");
    shadow.append(svg);
    document.documentElement.append(host);
    return { host, svg };
  }

  function showIndicator(state, correct = [], token) {
    if (state !== "idle" && token !== undefined && !validateQuestion(token, requiresStableBounds())) return false;
    clearTimeout(hideTimer);
    indicator?.host.remove();
    indicator = null;
    indicatorState = state;
    if (state === "idle") {
      observer?.disconnect();
      observer = null;
      snapshot = null;
      return true;
    }

    indicator = makeIndicator();
    const { svg } = indicator;
    const add = (tag, attributes) => {
      const shape = document.createElementNS(svg.namespaceURI, tag);
      for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
      svg.append(shape);
    };
    if (state === "error") {
      add("path", { d: "M2 4a2.5 2.5 0 1 1 4.1 2C5 6.6 4.5 7.1 4.5 8", stroke: "#bcbcbc",
        "stroke-width": 1.4, "stroke-linecap": "round", fill: "none" });
      add("circle", { cx: 4.5, cy: 10.5, r: 0.8, fill: "#bcbcbc" });
    } else {
      const positions = state === "scanning" ? [3.5] : [3.5, 11, 18.5, 26];
      positions.forEach((cx, index) => {
        const marked = correct.includes(index);
        add("circle", {
          cx, cy: 6, r: marked ? 3.2 : 2.3, fill: "#bcbcbc",
          opacity: marked || state === "scanning" ? 1 : 0.5,
        });
      });
    }
    if (state === "scanning") hideTimer = setTimeout(() => showIndicator("idle"), 25000);
    return true;
  }

  globalThis.quizAssistantPage = { readQuestion, validateQuestion, showIndicator };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.enabled?.newValue === false) showIndicator("idle");
  });
  for (const event of ["scroll", "resize"]) {
    window.addEventListener(event, () => {
      if (snapshot?.viewport || (requiresStableBounds() && !validateQuestion(snapshot.token, true))) showIndicator("idle");
    }, true);
  }
})();
