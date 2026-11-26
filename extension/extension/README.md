# Extensión de navegador — Asistente de cuestionarios

La extensión analiza preguntas de cuatro opciones mediante Gemini. Se ejecuta solo al pulsar el atajo, tanto para preguntas de respuesta única como múltiple.

## Instalación y uso

1. Abre `brave://extensions`, `chrome://extensions` o `edge://extensions`, activa el **Modo de desarrollador** y carga esta carpeta como extensión descomprimida.
2. Abre el popup de la extensión y guarda tu `GEMINI_API_KEY`. **Probar** envía una consulta corta de ejemplo a Gemini para comprobar que la clave permite generar respuestas; no usa el contenido de la pestaña.
3. Pon el cursor sobre la pregunta y pulsa **Ctrl + Mayús + Y** (en Mac, **⌘ + Mayús + Y**). Si solo hay una pregunta visible reconocida, no hace falta apuntarla.
4. Si el atajo está ocupado, reasígnalo en la página de atajos del navegador, por ejemplo `chrome://extensions/shortcuts` en Chrome.

En la esquina superior izquierda aparece un punto gris mientras se analiza. El resultado son cuatro puntos en el orden de las opciones: los más grandes y opacos señalan las correctas. Una **×** indica que no se pudo completar el análisis; el popup muestra el motivo. El indicador desaparece a los cinco segundos.

## Qué se envía a Gemini

- Se intenta extraer únicamente el enunciado y las opciones mediante el DOM de la pestaña activa. Se admiten los bloques de Moodle y los grupos semánticos de radio o casillas con enunciado.
- Cuando no se puede extraer el texto completo o la pregunta incluye información visual, se usa una captura de la pestaña. Si se detecta el bloque, la captura se recorta; si no se detecta, se envía el área visible. Si no caben el enunciado y las opciones, ajusta la vista antes de repetir el atajo.
- Se realiza una consulta por pregunta y se reutilizan los resultados durante la sesión del navegador. El popup indica si se usó texto, captura o caché y muestra el consumo de tokens si Gemini lo comunica.

## Pruebas

Desde la carpeta del proyecto, un nivel por encima de la carpeta que contiene `manifest.json`, ejecuta `node --test tests/test_extension.cjs`. Las pruebas simulan Gemini y no requieren una clave.
