# Asistente Visual Discreto de Cuestionarios

Este README describe la aplicación de escritorio. Hay dos extensiones de navegador que analizan preguntas bajo demanda y muestran las respuestas mediante puntos grises:

| Extensión | Carpeta que se carga en el navegador | Atajo predeterminado |
|---|---|---|
| [Original de GitHub](extension/README.md) | `extension/` | **Ctrl + Mayús + Q** |
| [Con captura automática](extension-captura/README.md) | `extension-captura/` | **Ctrl + Mayús + Z** |

Las rutas de la tabla son relativas a este README. Puedes cargar las dos carpetas por separado como extensiones descomprimidas. Cada extensión guarda su propia configuración y clave de Gemini.

Asistente en segundo plano que muestra un indicador discreto de **6x6 píxeles** en la esquina superior izquierda `(0, 0)` y analiza con **Gemini 2.5 Flash** la opción de un cuestionario señalada por el cursor.

## Indicador de colores

| Color | Significado |
| --- | --- |
| Gris oscuro / negro | En espera (`IDLE`) o sin pregunta clara (`NONE`) |
| Amarillo | Capturando y analizando con IA (`SCANNING`) |
| Verde | Opción correcta (`TRUE`) |
| Rojo | Opción incorrecta (`FALSE`) |

## Disparadores de escaneo

- **Automático por quietud**: dejar el ratón quieto durante `0.8` segundos tras moverlo.
- **Manual con ratón**: pulsar el **botón central** (rueda).
- **Manual con teclado**: pulsar `Ctrl + Shift + Q`.

## Estructura del proyecto

- `main.py`: coordinación general, hilos de trabajo y ciclo de vida.
- `overlay.py`: ventana Tkinter 6x6 siempre encima, sin bordes y click-through en Windows.
- `capture.py`: captura con `mss`, puntero rojo semitransparente y compresión JPEG en memoria con `Pillow`.
- `input_monitor.py`: detección de inactividad del ratón y atajos con `pynput`.
- `ai_client.py`: integración con `google-genai` (`gemini-2.5-flash`) y lectura de `.env`.
- `config.py`: constantes, colores, tiempos y prompt.

## Instalación y ejecución

1. Crea y activa un entorno virtual (recomendado):

   ```bash
   python -m venv .venv
   # En Windows:
   .venv\Scripts\activate
   # En Linux/macOS:
   source .venv/bin/activate
   ```

2. Instala las dependencias:

   ```bash
   pip install -r requirements.txt
   ```

3. Crea un archivo `.env` en esta carpeta y configura tu clave de Gemini:

   ```dotenv
   GEMINI_API_KEY=tu_clave
   ```

4. Ejecuta la aplicación:

   ```bash
   python main.py
   ```

> **Nota para Linux**: `pynput` requiere una sesión gráfica (X11 o compatibilidad XWayland) para escuchar eventos globales de ratón y teclado. En Windows, el píxel es transparente a los clics de forma automática mediante la API Win32.

## Pruebas

Desde esta carpeta, ejecuta `python -m unittest discover -s tests -v` para el escritorio. Para el navegador, consulta las instrucciones de pruebas de la [extensión original](extension/README.md#pruebas) y de la [variante con captura](extension-captura/README.md#pruebas).
