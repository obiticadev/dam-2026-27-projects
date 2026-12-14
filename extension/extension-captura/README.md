# Extensión de navegador — Asistente de cuestionarios con captura

La extensión analiza preguntas de cuatro opciones mediante Gemini 3.8 Flash. Se ejecuta solo al pulsar el atajo, tanto para preguntas de respuesta única como múltiple. No selecciona opciones ni envía formularios.

## Compatibilidad

- Chrome, Edge, Brave y otros navegadores de escritorio compatibles con Manifest V3 y las APIs de Chromium **106 o posterior**. Se recomienda una versión actualizada. No basta con que el navegador use Chromium: también debe admitir extensiones y estas APIs.
- El atajo funciona en páginas HTTP y HTTPS sin limitarse a dominios concretos. También admite archivos HTML locales (`file://`) si activas **Permitir el acceso a las URL de archivo** en los detalles de la extensión.
- No se admiten páginas internas del navegador, tiendas de extensiones ni visores PDF. En móviles no se garantiza compatibilidad.
- Se reconocen bloques Moodle, grupos semánticos (`fieldset`, `role="radiogroup"` o `role="group"`) con enunciado y cuatro opciones, y preguntas de texto seguidas por cuatro botones etiquetados `A.` a `D.`. Si no se reconoce la estructura, se captura automáticamente lo visible de la pestaña, incluidos los iframes que se vean.

## Instalación y uso

1. Abre `brave://extensions`, `chrome://extensions` o `edge://extensions`, activa el **Modo de desarrollador** y carga esta carpeta como extensión descomprimida.
2. Abre el popup de la extensión y guarda tu `GEMINI_API_KEY`. **Probar** envía una consulta corta de ejemplo a Gemini para comprobar que la clave permite generar respuestas; no usa el contenido de la pestaña.
3. Pon el cursor sobre la pregunta y pulsa **Ctrl + Mayús + Z** (en Mac, **⌘ + Mayús + Z**). Si solo hay una pregunta visible reconocida, no hace falta apuntarla.
4. Si el atajo está ocupado, reasígnalo en la página de atajos del navegador, por ejemplo `chrome://extensions/shortcuts` en Chrome.

Después de actualizar los archivos, pulsa **Recargar** en la página de extensiones y recarga también las pestañas donde la utilizabas.

En la esquina superior izquierda aparece un punto mientras se analiza la pregunta. El resultado se muestra como cuatro puntos grises repartidos en **30 píxeles de ancho**, en el orden de las opciones: los más grandes y opacos señalan las correctas. Un **?** indica que no se pudo obtener una respuesta; el popup muestra el motivo.

El resultado **no desaparece por tiempo**. Se retira al detectar un cambio en la pregunta, al volver a lanzar el análisis o al pausar el asistente. Con una captura de toda la parte visible de la pestaña, también se retira al desplazar o redimensionar la vista. Los errores asociados a una pregunta siguen el mismo criterio.

## Qué se envía a Gemini

- Se intenta extraer únicamente el enunciado y las opciones mediante el DOM de la pestaña activa. Se admiten los bloques de Moodle y los grupos semánticos de radio o casillas con enunciado.
- Si se reconoce el bloque pero hace falta una imagen, se envía el recorte de la pregunta. Si no se reconoce el bloque o el recorte no cabe en la vista, se envía **todo lo visible de la pestaña activa**, que puede incluir contenido ajeno al cuestionario.
- Para una captura, deben caber el enunciado, sus etiquetas y las opciones en la vista. Espera a que se carguen las imágenes y no desplaces ni cambies la vista durante el análisis.
- Se realiza una consulta por pregunta y se reutilizan los resultados durante la sesión del navegador. El popup indica si se usó texto, captura o caché y muestra el consumo de tokens si Gemini lo comunica.
- Antes de enviar y mostrar una respuesta se comprueba que la pregunta siga siendo la misma. Para la captura de toda la pestaña visible se comprueban la URL, el texto de la página y la posición y tamaño de la vista. Pausar el asistente retira el indicador e invalida el análisis, pero no cancela una petición que Google ya haya recibido.
- La clave se guarda en el almacenamiento local del perfil del navegador, no en el código ni mediante sincronización de la extensión. No es un almacén cifrado: no compartas tu perfil y protege tu clave en Google AI Studio.

## Límites

La comprobación de cambios cubre el DOM, etiquetas asociadas, recursos de imágenes y geometría del recorte. No garantiza detectar cambios de píxeles en vídeos, animaciones o canvas sin cambios en el DOM; utiliza preguntas estáticas. Gemini también puede equivocarse aunque devuelva un formato válido: los indicadores no son una garantía de corrección.

No se hacen reintentos automáticos de generación para evitar consultas y cargos duplicados. Un error de conexión, permisos, cuota o tiempo de espera se muestra en el popup. Si falla la prueba de la clave, comprueba que la guardaste antes y que tu proyecto tiene acceso al modelo.

## Pruebas

Desde la carpeta del proyecto, un nivel por encima de la carpeta que contiene `manifest.json`:

```bash
node --test tests/test_extension_captura.cjs tests/test_extension_captura_dom.cjs
```

Las pruebas del worker simulan Gemini, almacenamiento, pestañas y recorte; no requieren una clave ni envían datos a Google. Las pruebas DOM ejecutan `content.js` sobre páginas sintéticas en un Chromium real sin dependencias npm. Buscan `chromium` en el PATH; si usas otra ruta, define `CHROMIUM_PATH` con el ejecutable. Si no está disponible, ese bloque se marca como omitido, no como verificado.

Ejemplo en PowerShell:

```powershell
$env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node --test tests/test_extension_captura.cjs tests/test_extension_captura_dom.cjs
```

Estas pruebas no sustituyen una prueba manual de la extensión instalada, el atajo y una clave real en cada navegador. En Linux, el Chromium de pruebas se ejecuta sin sandbox únicamente sobre las páginas sintéticas locales y con un perfil temporal aislado; no se utiliza tu perfil personal.
