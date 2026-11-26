"""Configuración centralizada para el asistente visual de cuestionarios."""

from enum import Enum


class OverlayState(str, Enum):
    """Estados visuales posibles del píxel indicador."""

    IDLE = "idle"
    SCANNING = "scanning"
    CORRECT = "correct"
    INCORRECT = "incorrect"


STATE_COLORS: dict[OverlayState, str] = {
    OverlayState.IDLE: "#1E1E1E",       # Gris oscuro / negro (en espera)
    OverlayState.SCANNING: "#FFD600",   # Amarillo (escaneando)
    OverlayState.CORRECT: "#00E676",    # Verde (respuesta correcta)
    OverlayState.INCORRECT: "#FF1744",  # Rojo (respuesta incorrecta)
}

OVERLAY_SIZE_PX = 6
OVERLAY_POS_X = 0
OVERLAY_POS_Y = 0
OVERLAY_POLL_MS = 50

DWELL_SECONDS = 0.8
MOVE_THRESHOLD_PX = 3
HOTKEY_SCAN = "<ctrl>+<shift>+q"

POINTER_RADIUS_PX = 16
POINTER_FILL_RGBA = (255, 0, 0, 95)
POINTER_OUTLINE_RGBA = (255, 0, 0, 230)
POINTER_OUTLINE_WIDTH = 3
JPEG_QUALITY = 80
MAX_IMAGE_DIMENSION = 1920

GEMINI_MODEL = "gemini-2.5-flash"
QUIZ_PROMPT = (
    "Analiza la pregunta y el contexto visible en esta captura de pantalla. "
    "Fíjate en la opción que está señalando el indicador rojo (posición del cursor). "
    "Responde ÚNICAMENTE con la palabra TRUE si esa opción es la correcta, "
    "FALSE si es incorrecta, o NONE si no hay ninguna pregunta o el cursor no "
    "señala una opción clara."
)
