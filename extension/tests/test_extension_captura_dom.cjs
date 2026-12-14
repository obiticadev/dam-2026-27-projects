const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { test } = require("node:test");

// Sin dependencias npm: ejecuta el content script en un DOM real de Chromium.
const chromium = process.env.CHROMIUM_PATH || "chromium";
const available = spawnSync(chromium, ["--version"], { timeout: 5000 }).status === 0;

test("extracción y caducidad de resultados en Chromium real", { skip: !available && "Define CHROMIUM_PATH para ejecutar las pruebas DOM" }, () => {
  const directory = mkdtempSync(join(existsSync("/tmp/opencode") ? "/tmp/opencode" : tmpdir(), "quiz-dom-"));
  try {
    const content = readFileSync(join(__dirname, "../extension-captura/content.js"), "utf8");
    const html = `<!doctype html><meta charset="utf-8"><style>
      body { margin: 30px; } fieldset, .que { width: 500px; margin: 20px; }
      label { display: block; } .graphic { width: 40px; height: 40px; }
      </style><main id="fixture"></main><script>
      let storageListener;
      const shadowRoots = new WeakMap();
      const attachShadow = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function(options) {
        const root = attachShadow.call(this, options);
        shadowRoots.set(this, root);
        return root;
      };
      globalThis.chrome = { storage: { onChanged: { addListener(fn) { storageListener = fn; } } } };
      </script><script>${content}</script><script>
      (async () => {
        const results = [];
        const api = globalThis.quizAssistantPage;
        const fixture = document.getElementById("fixture");
        const host = () => document.querySelector('div[aria-hidden="true"]');
        const shapes = () => shadowRoots.get(host());
        const assert = (value, message) => { if (!value) throw new Error(message); };
        const choices = (count = 4) => Array.from({ length: count }, (_, i) =>
          '<label><input type="radio" name="answer">Opción ' + i + '</label>').join('');
        const group = (heading = 'Enunciado', count = 4) => '<fieldset><legend>' + heading + '</legend>' + choices(count) + '</fieldset>';
        const reset = async markup => {
          api.showIndicator('idle');
          fixture.innerHTML = markup;
          await new Promise(resolve => setTimeout(resolve, 0));
        };
        const run = async (name, fn) => {
          try { await fn(); results.push({ name, ok: true }); }
          catch (error) { results.push({ name, ok: false, error: error.message }); }
        };
        await run('grupo semántico: texto y orden de opciones', async () => {
          await reset(group());
          const q = api.readQuestion();
          assert(q.source === 'text', JSON.stringify(q));
          assert(q.question === 'Enunciado', 'Enunciado incorrecto');
          assert(q.options.join('|') === 'Opción 0|Opción 1|Opción 2|Opción 3', 'Orden incorrecto');
          assert(api.validateQuestion(q.token), 'Token inválido');
        });
        await run('Moodle: texto y etiquetas', async () => {
          await reset('<div class="que"><div class="content"><div class="formulation"><div class="qtext">Pregunta Moodle</div><div class="answer">' +
            Array.from({ length: 4 }, (_, i) => '<div class="r' + (i % 2) + '"><input type="checkbox"><div data-region="answer-label">Respuesta ' + i + '</div></div>').join('') + '</div></div></div></div>');
          const q = api.readQuestion();
          assert(q.source === 'text' && q.options[3] === 'Respuesta 3', JSON.stringify(q));
        });
        await run('pregunta con botones A–D: texto y cambio de enunciado', async () => {
          const buttons = Array.from('ABCD', letter => '<div><button><span>' + letter + '.</span> Opción ' + letter + '</button></div>').join('');
          await reset('<section><p>18/28</p><p>¿Enunciado?</p><div>' + buttons + '</div><button>Siguiente</button></section>');
          const q = api.readQuestion();
          assert(q.source === 'text' && q.question === '¿Enunciado?', JSON.stringify(q));
          assert(q.options.join('|') === 'Opción A|Opción B|Opción C|Opción D', 'Orden incorrecto');
          api.showIndicator('result', [3], q.token);
          fixture.querySelector('p + p').textContent = '¿Otra pregunta?';
          assert(!api.validateQuestion(q.token), 'Aceptó un enunciado modificado');
          fixture.querySelector('p + p').textContent = 'Menú';
          assert(api.readQuestion().source === 'capture', 'Extrajo texto de botones sin enunciado');
        });
        await run('imagen con alt vacío: captura recortada', async () => {
          await reset(group('Enunciado <img alt="" width="40" height="40" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2240%22 height=%2240%22/%3E">'));
          await Promise.all([...fixture.querySelectorAll('img')].map(image => image.decode()));
          const q = api.readQuestion();
          assert(q.source === 'capture' && q.bounds.width > q.bounds.right, JSON.stringify(q));
        });
        await run('fondo CSS y fórmula matemática: captura', async () => {
          for (const visual of ['<div class="graphic" style="background-image:linear-gradient(red,blue)"></div>', '<math><mi>x</mi></math>']) {
            await reset(group('Enunciado ' + visual));
            assert(api.readQuestion().source === 'capture', 'Se omitió información visual');
          }
        });
        await run('sin formato reconocido: captura visible automática y sin superposición', async () => {
          await reset('<p>Datos privados ajenos a una pregunta</p>');
          const children = document.documentElement.childElementCount;
          const q = api.readQuestion();
          assert(q.source === 'capture' && document.documentElement.childElementCount === children, JSON.stringify(q));
          const { left, top, right, bottom } = q.bounds;
          assert(left === 0 && top === 0 && right === innerWidth && bottom === innerHeight, 'La captura no cubre toda la vista');
          assert(api.validateQuestion(q.token, true), 'La captura no está lista');
          window.dispatchEvent(new Event('resize'));
          assert(!api.validateQuestion(q.token, true), 'Se aceptó una captura tras cambiar la vista');
        });
        await run('dos o cinco opciones: rechazo explícito', async () => {
          for (const count of [2, 5]) {
            await reset(group('Enunciado', count));
            assert(api.readQuestion().error.includes('cuatro'), 'No rechazó ' + count + ' opciones');
          }
        });
        await run('varias preguntas sin apuntar: rechazo', async () => {
          await reset(group('Una') + group('Otra'));
          assert(api.readQuestion().error.includes('varias'), 'Eligió una pregunta arbitraria');
        });
        await run('cambio de pregunta: invalida token y retira resultado', async () => {
          await reset(group());
          const q = api.readQuestion();
          api.showIndicator('result', [0], q.token);
          fixture.querySelector('legend').textContent = 'Otra pregunta';
          await new Promise(resolve => setTimeout(resolve, 0));
          assert(!api.validateQuestion(q.token), 'Aceptó una pregunta modificada');
          assert(!api.showIndicator('result', [0], q.token), 'Mostró una respuesta caducada');
          assert(!document.querySelector('div[aria-hidden="true"]'), 'No retiró el indicador');
        });
        await run('reordenación de opciones: invalida token', async () => {
          await reset(group());
          const q = api.readQuestion();
          api.showIndicator('result', [2], q.token);
          const fieldset = fixture.querySelector('fieldset');
          fieldset.append(fieldset.querySelector('label'));
          assert(!api.validateQuestion(q.token), 'Aceptó opciones reordenadas');
        });
        await run('desplazamiento de captura: invalida geometría', async () => {
          await reset(group('Enunciado <canvas width="40" height="40"></canvas>'));
          const q = api.readQuestion();
          assert(api.validateQuestion(q.token, true), 'Geometría inicial inválida');
          fixture.style.paddingTop = '30px';
          assert(!api.validateQuestion(q.token, true), 'Aceptó un recorte desplazado');
          fixture.style.paddingTop = '';
        });
        await run('pausar: invalida análisis en curso', async () => {
          await reset(group());
          const q = api.readQuestion();
          storageListener({ enabled: { newValue: false } }, 'local');
          assert(!api.validateQuestion(q.token), 'La pausa no invalidó el token');
        });
        await run('etiquetas ARIA externas: texto e invalidación', async () => {
          await reset('<h2 id="heading">Enunciado externo</h2><div role="radiogroup" aria-labelledby="heading">' + choices() + '</div>');
          const q = api.readQuestion();
          assert(q.source === 'text' && q.question === 'Enunciado externo', JSON.stringify(q));
          api.showIndicator('result', [2], q.token);
          document.getElementById('heading').textContent = 'Enunciado modificado';
          assert(!api.validateQuestion(q.token), 'No detectó el cambio de una etiqueta externa');
        });
        await run('imagen no cargada: rechazo explícito', async () => {
          await reset(group('Enunciado <img alt="" width="40" height="40" src="data:image/png;base64,invalida">'));
          assert(api.readQuestion().error.includes('imágenes sin cargar'), 'Se aceptó una imagen sin cargar');
        });
        await run('bloque recortado por la ventana: captura de lo visible', async () => {
          await reset(group('Enunciado <canvas width="40" height="40"></canvas>'));
          fixture.querySelector('fieldset').style.cssText = 'position:fixed;top:-60px;margin:0';
          const q = api.readQuestion();
          assert(q.source === 'capture' && q.bounds.top === 0 && q.bounds.bottom === innerHeight, JSON.stringify(q));
        });
        await run('estilo A: un punto al analizar, cuatro para el resultado e interrogación si falla', async () => {
          await reset(group());
          const q = api.readQuestion();
          api.showIndicator('scanning', [], q.token);
          assert(shapes().querySelectorAll('circle').length === 1, 'No se mostró un único punto al analizar');
          api.showIndicator('result', [2], q.token);
          assert(host().getBoundingClientRect().width === 30, 'El indicador no mide 30 px');
          const dots = [...shapes().querySelectorAll('circle')];
          assert(dots.length === 4, 'No hay cuatro puntos');
          assert(dots.map(dot => dot.getAttribute('cx')).join(',') === '3.5,11,18.5,26', 'Separación incorrecta');
          assert(dots[2].getAttribute('r') === '3.2' && dots[2].getAttribute('opacity') === '1', 'Punto correcto incorrecto');
          assert(dots[0].getAttribute('r') === '2.3' && dots[0].getAttribute('opacity') === '0.5', 'Punto secundario incorrecto');
          assert(dots.every(dot => dot.getAttribute('fill') === '#bcbcbc'), 'El estilo A debe ser gris');
          api.showIndicator('error', [], q.token);
          const hook = shapes().querySelector('path');
          const dot = shapes().querySelector('circle');
          assert(hook && dot && hook.getBBox().y < Number(dot.getAttribute('cy')), 'No se dibujó la interrogación');
        });
        await run('resultado persistente: no desaparece después de 31 segundos', async () => {
          await reset(group());
          const q = api.readQuestion();
          api.showIndicator('result', [2], q.token);
          await new Promise(resolve => setTimeout(resolve, 31000));
          assert(host() && shapes().querySelectorAll('circle').length === 4, 'El resultado caducó por tiempo');
          assert(api.validateQuestion(q.token), 'El token caducó por tiempo');
        });
        await run('resultado de captura: no se retira al desplazar o redimensionar', async () => {
          await reset(group('Enunciado <canvas width="40" height="40"></canvas>'));
          const q = api.readQuestion();
          api.showIndicator('result', [2], q.token);
          fixture.style.paddingTop = '30px';
          window.dispatchEvent(new Event('scroll'));
          window.dispatchEvent(new Event('resize'));
          await new Promise(resolve => setTimeout(resolve, 0));
          assert(host() && api.validateQuestion(q.token), 'Se retiró un resultado al mover la vista');
          fixture.style.paddingTop = '';
        });
        await run('repetir petición: retira el resultado e invalida el token anterior', async () => {
          await reset(group());
          const previous = api.readQuestion();
          api.showIndicator('result', [2], previous.token);
          const next = api.readQuestion();
          assert(!host(), 'La nueva petición no retiró el resultado anterior');
          assert(!api.validateQuestion(previous.token) && api.validateQuestion(next.token), 'Se reutilizó el token');
        });
        await run('error persistente: se retira al cambiar la pregunta, no por tiempo', async () => {
          await reset(group());
          const q = api.readQuestion();
          api.showIndicator('error', [], q.token);
          await new Promise(resolve => setTimeout(resolve, 6000));
          assert(host() && shapes().querySelector('path'), 'El ? caducó por tiempo');
          fixture.querySelector('legend').textContent = 'Siguiente pregunta';
          await new Promise(resolve => setTimeout(resolve, 0));
          assert(!host(), 'El ? no se retiró al cambiar de pregunta');
        });
        await run('selección de una opción nativa: conserva el resultado', async () => {
          await reset(group());
          const q = api.readQuestion();
          api.showIndicator('result', [2], q.token);
          fixture.querySelectorAll('input')[2].click();
          fixture.querySelector('fieldset').classList.add('answered');
          fixture.querySelectorAll('input')[2].setAttribute('aria-checked', 'true');
          fixture.querySelectorAll('label')[2].style.color = 'rgb(200, 200, 200)';
          await new Promise(resolve => setTimeout(resolve, 0));
          assert(host() && api.validateQuestion(q.token), 'Seleccionar una opción retiró el resultado');
        });
        api.showIndicator('idle');
        document.body.setAttribute('data-test-results', btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(results)))));
      })().catch(error => document.body.setAttribute('data-test-error', error.message));
      </script>`;
    const path = join(directory, "fixtures.html");
    writeFileSync(path, html);
    const output = execFileSync(chromium, [
      "--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--disable-background-networking",
      "--no-first-run", `--user-data-dir=${join(directory, "profile")}`, "--window-size=1200,900",
      "--virtual-time-budget=60000", "--dump-dom", pathToFileURL(path).href,
    ], { encoding: "utf8", timeout: 30000, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 2 * 1024 * 1024 });
    const match = output.match(/data-test-results="([^"]+)"/);
    assert.ok(match, `El navegador no terminó las pruebas: ${output.slice(-2000)}`);
    const results = JSON.parse(Buffer.from(match[1], "base64").toString());
    assert.equal(results.length, 21);
    for (const result of results) assert.equal(result.ok, true, `${result.name}: ${result.error}`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
