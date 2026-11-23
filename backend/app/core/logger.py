"""Sistema de telemetría dual para visualizar el pipeline en consola y en el Frontend."""

from __future__ import annotations

import os
import sys
import time
from contextlib import contextmanager
from datetime import datetime
from typing import Any, Iterator

try:
    import psutil
except ImportError:  # pragma: no cover
    psutil = None

_ANSI_RESET = "\033[0m"
_ANSI_DIM = "\033[2m"
_ANSI_BOLD = "\033[1m"
_ANSI_CYAN = "\033[36m"

_COLOR_NIVEL = {
    "info": "\033[34m",     # Azul
    "success": "\033[32m",  # Verde
    "warn": "\033[33m",     # Amarillo
    "error": "\033[31m",    # Rojo
}

_MODULO_FRONTEND_MAP = {
    "SISTEMA": "Worker",
    "INGESTA-ZIP": "Descompositor",
    "PARSER-MULTICORE": "Descompositor",
    "CLASIFICADOR-RF": "Estadístico",
    "AUDITOR-ANEXO22": "Aduanero Matemático",
}


def obtener_ram_mb() -> float:
    """Devuelve el consumo actual de RAM RSS del proceso en megabytes."""
    # En Linux leer /proc/self/status es más rápido y evita depender de psutil.
    proc_status = "/proc/self/status"
    if os.path.exists(proc_status):
        try:
            with open(proc_status, "r", encoding="utf-8") as fh:
                for line in fh:
                    if line.startswith("VmRSS:"):
                        kb = float(line.split()[1])
                        return round(kb / 1024.0, 2)
        except OSError:
            pass

    if psutil is not None:
        return round(psutil.Process(os.getpid()).memory_info().rss / (1024.0 * 1024.0), 2)

    return 0.0


class PipelineLogger:
    """Registra eventos con tiempo en ms y RAM en stdout y los acumula para BottomConsole."""

    def __init__(
        self,
        job_id: str = "job_local",
        enable_ansi: bool = True,
        stream: Any = None,
    ) -> None:
        """Inicializa la bitácora del job actual."""
        self.job_id = job_id
        self.enable_ansi = enable_ansi
        self._stream = stream
        self._t0_job = time.perf_counter()
        self._events: list[dict[str, Any]] = []
        self._timings_ms: dict[str, float] = {}
        self._seq = 0

    def _emit_stdout(
        self,
        timestamp: str,
        module: str,
        level: str,
        msg: str,
        duration_ms: float | None,
        ram_mb: float,
    ) -> None:
        out = self._stream if self._stream is not None else sys.stdout
        tag = f"[{module:<17}]"
        suffix_parts = []
        if duration_ms is not None:
            suffix_parts.append(f"{duration_ms:.2f} ms")
        if ram_mb > 0:
            suffix_parts.append(f"RAM: {ram_mb:.1f} MB")
        suffix = f" ({' | '.join(suffix_parts)})" if suffix_parts else ""

        if self.enable_ansi:
            color = _COLOR_NIVEL.get(level, _ANSI_CYAN)
            line = (
                f"{_ANSI_DIM}[{timestamp}]{_ANSI_RESET} "
                f"{_ANSI_BOLD}{color}{tag}{_ANSI_RESET} "
                f"{msg}"
                f"{_ANSI_CYAN}{suffix}{_ANSI_RESET}"
            )
        else:
            line = f"[{timestamp}] {tag} {msg}{suffix}"

        print(line, file=out, flush=True)

    def log(
        self,
        module: str,
        msg: str,
        level: str = "info",
        duration_ms: float | None = None,
    ) -> dict[str, Any]:
        """Registra un evento en consola y lo guarda en formato compatible con el Frontend."""
        self._seq += 1
        norm_level = level if level in _COLOR_NIVEL else "info"
        now_str = datetime.now().strftime("%H:%M:%S.%f")[:-3]
        ram_mb = obtener_ram_mb()

        if duration_ms is not None:
            self._timings_ms[module] = round(self._timings_ms.get(module, 0.0) + duration_ms, 2)

        self._emit_stdout(now_str, module, norm_level, msg, duration_ms, ram_mb)

        msg_con_tiempo = f"{msg} [{duration_ms:.2f} ms]" if duration_ms is not None else msg
        frontend_module = _MODULO_FRONTEND_MAP.get(module, "Worker")
        event = {
            "id": f"{self.job_id}_{self._seq:04d}",
            "time": now_str,
            "timestamp": now_str,
            "module": frontend_module,
            "raw_module": module,
            "level": norm_level,
            "msg": msg_con_tiempo,
            "message": msg_con_tiempo,
            "duration_ms": round(duration_ms, 2) if duration_ms is not None else None,
            "ram_mb": ram_mb,
        }
        self._events.append(event)
        return event

    def info(self, module: str, msg: str, duration_ms: float | None = None) -> dict[str, Any]:
        """Atajo para emitir un log de nivel info."""
        return self.log(module, msg, level="info", duration_ms=duration_ms)

    def success(self, module: str, msg: str, duration_ms: float | None = None) -> dict[str, Any]:
        """Atajo para emitir un log de nivel success."""
        return self.log(module, msg, level="success", duration_ms=duration_ms)

    def warn(self, module: str, msg: str, duration_ms: float | None = None) -> dict[str, Any]:
        """Atajo para emitir un log de nivel warn."""
        return self.log(module, msg, level="warn", duration_ms=duration_ms)

    def error(self, module: str, msg: str, duration_ms: float | None = None) -> dict[str, Any]:
        """Atajo para emitir un log de nivel error."""
        return self.log(module, msg, level="error", duration_ms=duration_ms)

    @contextmanager
    def step(
        self,
        module: str,
        start_msg: str,
        done_msg: str | None = None,
    ) -> Iterator[dict[str, Any]]:
        """Mide automáticamente la duración en ms y delta de RAM de un bloque."""
        ram_inicio = obtener_ram_mb()
        t0 = time.perf_counter()
        self.info(module, start_msg)
        ctx_meta: dict[str, Any] = {"done_msg": done_msg}
        try:
            yield ctx_meta
        except Exception as exc:
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            self.error(module, f"Fallo en paso ({start_msg}): {exc}", duration_ms=elapsed_ms)
            raise
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        ram_fin = obtener_ram_mb()
        delta_ram = ram_fin - ram_inicio
        final_msg = ctx_meta.get("done_msg") or f"{start_msg} — completado (ΔRAM: {delta_ram:+.1f} MB)"
        self.success(module, final_msg, duration_ms=elapsed_ms)

    def get_events(self) -> list[dict[str, Any]]:
        """Devuelve una copia ordenada de los logs acumulados."""
        return list(self._events)

    def get_summary_metrics(self) -> dict[str, Any]:
        """Devuelve métricas globales de ejecución y latencia del job."""
        total_ms = round((time.perf_counter() - self._t0_job) * 1000.0, 2)
        return {
            "job_id": self.job_id,
            "total_duration_ms": total_ms,
            "ram_actual_mb": obtener_ram_mb(),
            "timings_por_modulo_ms": dict(self._timings_ms),
            "total_eventos": len(self._events),
        }

