(() => {
  "use strict";

  if (globalThis.quizAssistantPage) return;

  const GROUP = "fieldset, [role='radiogroup'], [role='group']";
  const CONTROL = "input[type='radio'], input[type='checkbox'], [role='radio'], [role='checkbox']";
  const MEDIA = "img:not([alt='']), canvas, svg, video, iframe, object";
  let indicator;
  let hideTimer;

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
    return media.some((item) => visible(item) && !item.closest("[role='presentation'], [role='none']"));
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
    const inView = questions.filter((block) => {
      const rect = block.getBoundingClientRect();
      return rect.right > 0 && rect.bottom > 0 && rect.left < width && rect.top < height;
    });
    const selected = inView.find((block) => block.matches(`${block.localName}:hover`)) ||
      (inView.length === 1 ? inView[0] : null);
    if (!selected) {
      return inView.length > 1 ?
        { error: "Hay varias preguntas visibles. Coloca el cursor sobre la que quieras analizar." } :
        { source: "capture" };
    }

    const heading = selected.querySelector(selected.matches(".que") ? ".qtext" : ":scope > legend");
    const linked = heading ? [heading] : linkedLabels(selected);
    const question = accessibleText(selected, linked);
    const choices = getChoices(selected.matches(".que") ? selected.querySelector(".answer") || selected : selected);
    if (choices.length === 4 && question.trim() && !linked.some(hasMedia) &&
        choices.every((choice) => choice.text.trim() && !choice.media)) {
      return { source: "text", question, options: choices.map((choice) => choice.text) };
    }
    if (choices.length > 4) return { error: "Esta pregunta tiene más de cuatro opciones." };

    const region = selected.querySelector(":scope > .content > .formulation") || selected;
    const { left, top, right, bottom } = region.getBoundingClientRect();
    if (left < 0 || top < 0 || right > width || bottom > height) {
      return { error: "Para usar la captura, pon toda la pregunta y sus opciones a la vista." };
    }
    return { source: "capture", bounds: { left, top, right, bottom, width, height } };
  }

  function makeIndicator() {
    const host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = [
      "all: initial", "position: fixed", "top: 0", "left: 0", "display: block",
      "width: 14px", "height: 6px", "pointer-events: none", "z-index: 2147483647",
    ].join(" !important; ") + " !important;";
    const shadow = host.attachShadow({ mode: "closed" });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 14 6");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "6");
    shadow.append(svg);
    document.documentElement.append(host);
    return { host, svg };
  }

  function showIndicator(state, correct = []) {
    clearTimeout(hideTimer);
    indicator?.host.remove();
    indicator = null;
    if (state === "idle") return;

    indicator = makeIndicator();
    const { host, svg } = indicator;
    const add = (tag, attributes) => {
      const shape = document.createElementNS(svg.namespaceURI, tag);
      for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
      svg.append(shape);
    };
    if (state === "error") {
      add("path", { d: "M1 1L5 5M5 1L1 5", stroke: "#808080", "stroke-opacity": 0.45 });
    } else {
      const positions = state === "scanning" ? [1.5] : [1.5, 5.2, 8.8, 12.5];
      positions.forEach((cx, index) => {
        const marked = correct.includes(index);
        add("circle", {
          cx, cy: 3, r: marked ? 1.5 : 1, fill: "#808080",
          opacity: marked || state === "scanning" ? 0.45 : 0.15,
        });
      });
    }
    hideTimer = setTimeout(() => host.remove(), state === "scanning" ? 25000 : 5000);
  }

  globalThis.quizAssistantPage = { readQuestion, showIndicator };
})();
