const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../extension/background.js"), "utf8");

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

test("el escaneo envía texto primero y usa una imagen solo si falta el texto", async () => {
  const session = {};
  const diagnostics = {};
  const sent = [];
  let captures = 0;
  let question = { source: "text", question: "Enunciado", options: ["Uno", "Dos", "Tres", "Cuatro"] };
  const tab = { id: 2, windowId: 1 };
  const worker = loadWorker(session, async (_url, request) => {
    sent.push(JSON.parse(request.body).contents[0].parts);
    return { ok: true, json: async () => modelReply("[2]") };
  }, {
    scripting: {
      executeScript: async ({ files, args }) => files ? [{ documentId: "documento" }] :
        [{ result: args[0] === "readQuestion" ? question : undefined }],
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
  assert.equal(captures, 1);
  assert.equal(sent[1][1].inlineData.mimeType, "image/png");

  question = { error: "Hay varias preguntas visibles." };
  await worker.scanQuestion(tab);
  assert.equal(captures, 1);
  assert.equal(sent.length, 2);
  assert.equal(diagnostics.lastDebugInfo.error, question.error);
});
