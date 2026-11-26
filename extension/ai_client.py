"""Cliente de IA usando la librería oficial google-genai."""

from __future__ import annotations

import os
import re
from typing import Literal

from dotenv import load_dotenv
from google import genai
from google.genai import types

from config import GEMINI_MODEL, QUIZ_PROMPT, OverlayState

QuizVerdict = Literal["TRUE", "FALSE", "NONE"]

_VERDICT_PATTERN = re.compile(r"\b(TRUE|FALSE|NONE)\b")


def parse_verdict(raw_text: str | None) -> QuizVerdict:
    """Normaliza la respuesta del modelo a TRUE, FALSE o NONE."""
    if not raw_text:
        return "NONE"
    cleaned = raw_text.strip().upper()
    if cleaned in ("TRUE", "FALSE", "NONE"):
        return cleaned  # type: ignore[return-value]
    match = _VERDICT_PATTERN.search(cleaned)
    if match:
        return match.group(1)  # type: ignore[return-value]
    return "NONE"


def verdict_to_overlay_state(verdict: QuizVerdict) -> OverlayState:
    """Mapea el veredicto de Gemini al estado visual del overlay."""
    if verdict == "TRUE":
        return OverlayState.CORRECT
    if verdict == "FALSE":
        return OverlayState.INCORRECT
    return OverlayState.IDLE


class GeminiQuizClient:
    """Cliente encargado de enviar capturas de pantalla a Gemini 2.5 Flash."""

    def __init__(
        self,
        api_key: str | None = None,
        model: str = GEMINI_MODEL,
        prompt: str = QUIZ_PROMPT,
    ) -> None:
        load_dotenv()
        resolved_key = api_key or os.getenv("GEMINI_API_KEY", "").strip()
        if not resolved_key:
            raise ValueError(
                "No se encontró GEMINI_API_KEY. Configúrala en el archivo .env o en las variables de entorno."
            )
        self._client = genai.Client(api_key=resolved_key)
        self._model = model
        self._prompt = prompt

    def analyze_screenshot(self, jpeg_bytes: bytes) -> QuizVerdict:
        """Envía una imagen JPEG a Gemini y devuelve TRUE, FALSE o NONE."""
        image_part = types.Part.from_bytes(
            data=jpeg_bytes,
            mime_type="image/jpeg",
        )
        response = self._client.models.generate_content(
            model=self._model,
            contents=[image_part, self._prompt],
            config=types.GenerateContentConfig(
                temperature=0.0,
            ),
        )
        return parse_verdict(getattr(response, "text", None))
