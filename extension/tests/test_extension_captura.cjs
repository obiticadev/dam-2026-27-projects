const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../extension-captura/background.js"), "utf8");

function modelReply(answer, finishReason = "STOP") {
  return {
    candidates: [{ finishReason, content: { parts: [{ text: answer }] } }],
    usageMetadata: { totalTokenCount: 100 },
  };
}

function loadWorker(session, fetch, extraChrome = {}) {
  const worker = vm.createContext({
    console, crypto: webcrypto, fetch, TextEncoder, AbortSignal,
    chrome: {
      commands: { onCommand: { addListener() {} } },
      runtime: { onMessage: { addListener() {} } },
      storage: {
        session: {
          get: async (defaults) => ({ ...defaults, ...structuredClone(session) }),
          set: async (values) => Object.assign(session, structuredClone(values)),
        },
      },
      ...extraChrome,
    },
  });
  vm.runInContext(source, worker);
  return worker;
}

test("una pregunta admite varias respuestas y solo se genera una vez", async () => {
  const session = {};
  let requests = 0;
  const fetch = async () => {
    requests++;
    await new Promise((resolve) => setImmediate(resolve));
    return { ok: true, json: async () => modelReply("[0,2]") };
  };
  const worker = loadWorker(session, fetch);
  const parts = [{ text: "Enunciado y cuatro opciones" }];
  const results = await Promise.all([worker.analyze("prueba", parts), worker.analyze("prueba", parts)]);
  assert.equal(requests, 1);
  assert.deepEqual(results.map((result) => [...result.correct]), [[0, 2], [0, 2]]);

  const restarted = loadWorker(session, fetch);
  const cached = await restarted.analyze("prueba", parts);
  assert.equal(cached.cached, true);
  assert.equal(requests, 1);
});

test("se rechazan las respuestas ambiguas, inválidas o incompletas", () => {
  const { readAnswer } = loadWorker({});
  for (const answer of ["[]", "[1,1]", "[4]", "[0.5]", "Podría ser [0] o [1]"]) {
    assert.throws(() => readAnswer(modelReply(answer)));
  }
  assert.throws(() => readAnswer(modelReply("[1]", "MAX_TOKENS")));
  for (const data of [null, {}, { candidates: [{ finishReason: "STOP", content: { parts: {} } }] }]) {
    assert.throws(() => readAnswer(data), /Gemini no devolvió|formato inválido/);
  }
});

test("los errores de red, timeout, cuota y JSON inválido tienen mensajes claros", async () => {
  for (const [fetch, expected] of [
    [async () => { throw new TypeError("Failed to fetch"); }, /conectar con Gemini/],
    [async () => { const error = new Error(); error.name = "TimeoutError"; throw error; }, /demasiado/],
    [async () => ({ ok: false, status: 429 }), /limitado/],
    [async () => ({ ok: true, json: async () => { throw new SyntaxError(); } }), /JSON válida/],
  ]) {
    const worker = loadWorker({}, fetch);
    await assert.rejects(worker.geminiRequest("ficticia", {}), expected);
  }
});

test("un 403 conserva el motivo de Google sin mostrar el contenido de la respuesta", async () => {
  const { geminiRequest } = loadWorker({}, async () => ({
    ok: false,
    status: 403,
    json: async () => ({
      error: {
        message: "Identificador privado del proyecto",
        details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_HTTP_REFERRER_BLOCKED" }],
      },
    }),
  }));
  await assert.rejects(geminiRequest("prueba", {}), (error) => {
    assert.match(error.message, /HTTP 403 · API_KEY_HTTP_REFERRER_BLOCKED.*restricción por sitio web/);
    assert.doesNotMatch(error.message, /Identificador privado/);
    return true;
  });
});

test("un 403 sin motivo estructurado puede identificar un bloqueo del proyecto", async () => {
  const { geminiRequest } = loadWorker({}, async () => ({
    ok: false,
    status: 403,
    json: async () => ({ error: { message: "Your project has been denied access: proyecto privado" } }),
  }));
  await assert.rejects(geminiRequest("prueba", {}), (error) => {
    assert.match(error.message, /restringido la generación para este proyecto/);
    assert.doesNotMatch(error.message, /proyecto privado/);
    return true;
  });
});

test("Probar usa la misma API de generación que el escaneo", async () => {
  let onMessage;
  loadWorker({}, async (url, request) => {
    assert.match(url, /:generateContent$/);
    assert.equal(request.method, "POST");
    assert.deepEqual(JSON.parse(request.body).contents, [{ parts: [{ text: "Devuelve exactamente [0]." }] }]);
    return { ok: true, json: async () => modelReply("[0]") };
  }, {
    runtime: { onMessage: { addListener(listener) { onMessage = listener; } } },
    storage: { local: { get: async () => ({ geminiApiKey: "prueba" }) } },
  });
  const result = await new Promise((resolve) => onMessage({ type: "TEST_API_KEY" }, {}, resolve));
  assert.equal(result.ok, true, result.error);
});

test("el escaneo prioriza texto y nunca captura la pestaña sin un recorte válido", async () => {
  const session = {};
  const diagnostics = {};
  const sent = [];
  let captures = 0;
  let question = { source: "text", question: "Enunciado", options: ["Uno", "Dos", "Tres", "Cuatro"] };
  const tab = { id: 2, windowId: 1, url: "https://example.test/cuestionario" };
  const worker = loadWorker(session, async (_url, request) => {
    sent.push(JSON.parse(request.body).contents[0].parts);
    return { ok: true, json: async () => modelReply("[2]") };
  }, {
    scripting: {
      executeScript: async ({ files, args }) => files ? [{ documentId: "documento" }] :
        [{ result: args[0] === "readQuestion" ? { token: 1, ...question } : true }],
    },
    tabs: {
      query: async () => [tab],
      captureVisibleTab: async () => {
        captures++;
        return "data:image/png;base64,eA==";
      },
    },
    storage: {
      session: { get: async (defaults) => ({ ...defaults, ...session }), set: async (values) => Object.assign(session, values) },
      local: {
        get: async () => ({ enabled: true, geminiApiKey: "prueba" }),
        set: async (values) => Object.assign(diagnostics, values),
      },
    },
  });
  await worker.scanQuestion(tab);
  assert.equal(captures, 0);
  assert.deepEqual(JSON.parse(sent[0][1].text).opciones, question.options);
  assert.equal(diagnostics.lastDebugInfo.usage.total, 100);

  question = { source: "capture" };
  await worker.scanQuestion(tab);
  assert.equal(captures, 0);
  assert.match(diagnostics.lastDebugInfo.error, /recorte válido/);

  question = { error: "Hay varias preguntas visibles." };
  await worker.scanQuestion(tab);
  assert.equal(captures, 0);
  assert.equal(sent.length, 1);
  assert.equal(diagnostics.lastDebugInfo.error, question.error);
});

function scanHarness({ validate = () => true, request, capture, extra = {} } = {}) {
  const session = {};
  const diagnostics = {};
  const indicators = [];
  const tab = { id: 5, windowId: 1, url: "https://example.test/quiz" };
  const settings = { enabled: true, geminiApiKey: "ficticia" };
  const question = { token: 1, source: "text", question: "Pregunta", options: ["A", "B", "C", "D"] };
  let requests = 0;
  const worker = loadWorker(session, async (...args) => {
    requests++;
    return request ? request(...args) : { ok: true, json: async () => modelReply("[1]") };
  }, {
    scripting: { executeScript: async ({ files, args }) => {
      if (files) return [{ documentId: "doc" }];
      if (args[0] === "readQuestion") return [{ result: question }];
      if (args[0] === "validateQuestion") return [{ result: validate() }];
      indicators.push(args[1]);
      if (args[1][0] === "scanning") return [{ result: validate() }];
      return [{ result: true }];
    } },
    tabs: { query: async () => [tab], captureVisibleTab: capture },
    storage: {
      session: { get: async d => ({ ...d, ...session }), set: async v => Object.assign(session, v) },
      local: { get: async () => ({ ...settings }), set: async v => Object.assign(diagnostics, v) },
    },
    ...extra,
  });
  return { worker, tab, settings, question, diagnostics, indicators, get requests() { return requests; } };
}

test("no muestra resultados si la pregunta cambia durante la consulta", async () => {
  let current = true;
  const h = scanHarness({ validate: () => current, request: async () => {
    current = false;
    return { ok: true, json: async () => modelReply("[0]") };
  } });
  await h.worker.scanQuestion(h.tab);
  assert.equal(h.requests, 1);
  assert.equal(h.indicators.some(([state]) => state === "result"), false);
  assert.match(h.diagnostics.lastDebugInfo.error, /cambió/);
});

test("no consulta Gemini si la pregunta ya cambió antes de enviar", async () => {
  const h = scanHarness({ validate: () => false });
  await h.worker.scanQuestion(h.tab);
  assert.equal(h.requests, 0);
});

test("dos atajos simultáneos en la misma pestaña no duplican la consulta", async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const h = scanHarness({ request: async () => {
    await gate;
    return { ok: true, json: async () => modelReply("[0]") };
  } });
  const first = h.worker.scanQuestion(h.tab);
  await h.worker.scanQuestion(h.tab);
  release();
  await first;
  assert.equal(h.requests, 1);
});

test("un fallo de red no bloquea futuros escaneos", async () => {
  let fail = true;
  const h = scanHarness({ request: async () => {
    if (fail) throw new TypeError("sin conexión");
    return { ok: true, json: async () => modelReply("[0]") };
  } });
  await h.worker.scanQuestion(h.tab);
  assert.equal(h.diagnostics.lastDebugInfo.ok, false);
  assert.equal(h.indicators.find(([state]) => state === "error")?.[2], h.question.token,
    "El ? debe seguir asociado a la pregunta para retirarse cuando cambie");
  fail = false;
  await h.worker.scanQuestion(h.tab);
  assert.equal(h.diagnostics.lastDebugInfo.ok, true);
  assert.equal(h.requests, 2);
});

test("no muestra respuestas al pausar durante una consulta y permite volver a escanear", async () => {
  const h = scanHarness({ request: async () => {
    h.settings.enabled = false;
    return { ok: true, json: async () => modelReply("[0]") };
  } });
  await h.worker.scanQuestion(h.tab);
  assert.equal(h.indicators.some(([state]) => state === "result"), false);
  h.settings.enabled = true;
  await h.worker.scanQuestion(h.tab);
  assert.equal(h.indicators.some(([state]) => state === "result"), true);
});

test("las páginas internas se rechazan sin inyectar ni enviar consultas", async () => {
  const h = scanHarness({ extra: {
    scripting: { executeScript: async () => assert.fail("No debe intentar inyectar en páginas internas") },
  } });
  h.tab.url = "chrome://settings";
  await h.worker.scanQuestion(h.tab);
  assert.equal(h.requests, 0);
  assert.match(h.diagnostics.lastDebugInfo.error, /HTTP o HTTPS/);
});

test("el atajo admite archivos HTML locales cuando el navegador permite la inyección", async () => {
  const h = scanHarness();
  h.tab.url = "file:///tmp/cuestionario.html";
  await h.worker.scanQuestion(h.tab);
  assert.equal(h.diagnostics.lastDebugInfo.ok, true, h.diagnostics.lastDebugInfo.error);
  assert.equal(h.requests, 1);
});

test("la captura usa los límites de la pregunta o toda la vista sin esperar interacción", async () => {
  let closed = false;
  let drawn;
  let sent;
  const h = scanHarness({ capture: async () => "data:image/png;base64,imagen", request: async (_url, req) => {
    sent = JSON.parse(req.body).contents[0].parts;
    return { ok: true, json: async () => modelReply("[3]") };
  } });
  Object.assign(h.question, { source: "capture", bounds: { left: 10, top: 20, right: 110, bottom: 120, width: 800, height: 600 } });
  h.worker.createImageBitmap = async () => ({ width: 1600, height: 1200, close() { closed = true; } });
  h.worker.OffscreenCanvas = class {
    constructor(width) { this.width = width; }
    getContext() { return { drawImage: (...args) => { drawn = args.slice(1); } }; }
    async convertToBlob() {
      return { arrayBuffer: async () => new Uint8Array([1, 2, this.width === 200 ? 3 : 4]).buffer };
    }
  };
  h.worker.btoa = value => Buffer.from(value, "binary").toString("base64");
  // La lectura del data URL es local y no cuenta como consulta a Gemini.
  const apiFetch = h.worker.fetch;
  h.worker.fetch = async (url, ...args) => url.startsWith("data:") ? { blob: async () => ({}) } : apiFetch(url, ...args);
  await h.worker.scanQuestion(h.tab);
  assert.equal(h.diagnostics.lastDebugInfo.ok, true, h.diagnostics.lastDebugInfo.error);
  assert.deepEqual(drawn, [20, 40, 200, 200, 0, 0, 200, 200]);
  assert.equal(sent[1].inlineData.data, "AQID");
  Object.assign(h.question.bounds, { left: 0, top: 0, right: 800, bottom: 600 });
  await h.worker.scanQuestion(h.tab);
  assert.equal(h.diagnostics.lastDebugInfo.ok, true, h.diagnostics.lastDebugInfo.error);
  assert.deepEqual(drawn, [0, 0, 1600, 1200, 0, 0, 1600, 1200]);
  assert.deepEqual(h.indicators.map(([state]) => state), ["scanning", "result", "scanning", "result"]);
  assert.equal(sent[1].inlineData.data, "AQIE");
  assert.equal(closed, true);
});

test("la captura se descarta si la pestaña deja de estar activa", async () => {
  const h = scanHarness({ extra: { tabs: { query: async () => [{ id: 999 }] } } });
  Object.assign(h.question, { source: "capture", bounds: { left: 0, top: 0, right: 100, bottom: 100, width: 800, height: 600 } });
  await h.worker.scanQuestion(h.tab);
  assert.equal(h.requests, 0);
  assert.match(h.diagnostics.lastDebugInfo.error, /pestaña cambió/);
});

test("limpiar la caché durante una consulta no permite que se repueble con esa respuesta", async () => {
  const session = {};
  let listener;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const worker = loadWorker(session, async () => {
    await gate;
    return { ok: true, json: async () => modelReply("[0]") };
  }, { runtime: { onMessage: { addListener(fn) { listener = fn; } } } });
  const pending = worker.analyze("ficticia", [{ text: "pregunta" }]);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => listener({ type: "CLEAR_CACHE" }, {}, resolve));
  release();
  await pending;
  assert.deepEqual(session.questionCache, {});
});
