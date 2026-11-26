"""Pruebas unitarias para la lógica central del asistente."""

from __future__ import annotations

import sys
import types
import unittest
from unittest.mock import MagicMock

# Stubs mínimos para poder probar módulos en entornos sin dependencias externas instaladas.
if "dotenv" not in sys.modules:
    dotenv_stub = types.ModuleType("dotenv")
    dotenv_stub.load_dotenv = lambda *args, **kwargs: True
    sys.modules["dotenv"] = dotenv_stub

if "google" not in sys.modules:
    google_stub = types.ModuleType("google")
    genai_stub = types.ModuleType("google.genai")
    genai_types_stub = types.ModuleType("google.genai.types")
    genai_stub.Client = MagicMock()
    genai_stub.types = genai_types_stub
    google_stub.genai = genai_stub
    sys.modules["google"] = google_stub
    sys.modules["google.genai"] = genai_stub
    sys.modules["google.genai.types"] = genai_types_stub

if "pynput" not in sys.modules:
    pynput_stub = types.ModuleType("pynput")
    mouse_stub = types.ModuleType("pynput.mouse")
    keyboard_stub = types.ModuleType("pynput.keyboard")

    class _Button:
        middle = "middle"
        left = "left"

    mouse_stub.Button = _Button
    mouse_stub.Listener = MagicMock()
    mouse_stub.Controller = MagicMock()
    keyboard_stub.GlobalHotKeys = MagicMock()
    pynput_stub.mouse = mouse_stub
    pynput_stub.keyboard = keyboard_stub
    sys.modules["pynput"] = pynput_stub
    sys.modules["pynput.mouse"] = mouse_stub
    sys.modules["pynput.keyboard"] = keyboard_stub

from ai_client import parse_verdict, verdict_to_overlay_state
from config import OverlayState
from input_monitor import InputMonitor


class TestAIClientParsing(unittest.TestCase):
    def test_parse_verdict_exact_and_noisy(self) -> None:
        self.assertEqual(parse_verdict("TRUE"), "TRUE")
        self.assertEqual(parse_verdict("  false. "), "FALSE")
        self.assertEqual(parse_verdict("NONE\n"), "NONE")
        self.assertEqual(parse_verdict("Respuesta: TRUE"), "TRUE")
        self.assertEqual(parse_verdict(""), "NONE")
        self.assertEqual(parse_verdict(None), "NONE")
        self.assertEqual(parse_verdict("desconocido"), "NONE")

    def test_verdict_to_overlay_state(self) -> None:
        self.assertEqual(verdict_to_overlay_state("TRUE"), OverlayState.CORRECT)
        self.assertEqual(verdict_to_overlay_state("FALSE"), OverlayState.INCORRECT)
        self.assertEqual(verdict_to_overlay_state("NONE"), OverlayState.IDLE)


class TestInputMonitor(unittest.TestCase):
    def test_dwell_triggers_once_after_delay(self) -> None:
        triggers: list[tuple[int, int, str]] = []
        monitor = InputMonitor(
            on_trigger=lambda x, y, reason: triggers.append((x, y, reason)),
            dwell_seconds=0.8,
            move_threshold_px=3,
        )

        monitor.handle_mouse_move(100, 200, now=10.0)
        self.assertFalse(monitor.check_dwell(now=10.5))
        self.assertEqual(triggers, [])

        # Micro-movimiento dentro del umbral no debe reiniciar el temporizador.
        monitor.handle_mouse_move(101, 201, now=10.6)
        self.assertTrue(monitor.check_dwell(now=10.85))
        self.assertEqual(triggers, [(101, 201, "dwell")])

        # No vuelve a disparar hasta que el ratón se mueva de nuevo.
        self.assertFalse(monitor.check_dwell(now=12.0))
        self.assertEqual(len(triggers), 1)

    def test_manual_triggers(self) -> None:
        triggers: list[tuple[int, int, str]] = []
        monitor = InputMonitor(
            on_trigger=lambda x, y, reason: triggers.append((x, y, reason)),
        )
        from pynput import mouse

        monitor.handle_mouse_move(300, 400, now=1.0)
        monitor.handle_mouse_click(300, 400, mouse.Button.middle, True)
        monitor.handle_hotkey()

        self.assertEqual(
            triggers,
            [(300, 400, "middle_click"), (300, 400, "hotkey")],
        )


if __name__ == "__main__":
    unittest.main()
