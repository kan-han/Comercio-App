"""Utilidades centrales del backend (telemetría y logging dual en vivo)."""

from .logger import PipelineLogger, obtener_ram_mb

__all__ = ["PipelineLogger", "obtener_ram_mb"]

