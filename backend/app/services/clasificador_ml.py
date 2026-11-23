"""Servicio autónomo de clasificación documental basado en el pipeline RandomForest exportado."""

from __future__ import annotations

import os
import re
import time
from pathlib import Path
from typing import Any

import numpy as np

from ..core.logger import PipelineLogger
from ..schemas import NOMBRES_AMIGABLES_CLASE

DEFAULT_FEATURES_NUMERICAS: tuple[str, ...] = (
    "peso_kb",
    "num_paginas",
    "paginas_ocr",
    "ratio_ocr",
    "num_bloques_xy",
    "bloques_por_pagina",
    "orientacion_ratio",
    "confianza_prom",
    "num_nodos_xml",
    "total_caracteres",
    "total_palabras",
    "total_lineas",
    "ratio_digitos",
    "ratio_mayusculas",
    "num_pipes",
)

# Patrones precompilados idénticos a la sanitización de las Etapas B/C del notebook2.ipynb.
_RE_BASE64 = re.compile(r"[A-Za-z0-9+/=]{60,}")
_RE_EMAIL = re.compile(r"\b[\w\.-]+@[\w\.-]+\.\w+\b")
_RE_RFC = re.compile(r"\b[a-zA-ZñÑ&]{3,4}\d{6}[a-zA-Z0-9]{3}\b")
_RE_TOKENS = re.compile(r"[a-záéíóúüñ]{3,}")

_JOBLIB_FILENAME = "09_pipeline_clasificador_aduanal.joblib"


def resolver_ruta_joblib(custom_path: str | Path | None = None) -> Path:
    """Localiza el artefacto .joblib entre rutas locales de host, env var y Docker."""
    candidatos: list[Path] = []
    if custom_path is not None:
        candidatos.append(Path(custom_path))

    env_path = os.getenv("MODELO_JOBLIB_PATH")
    if env_path:
        candidatos.append(Path(env_path))

    backend_dir = Path(__file__).resolve().parents[2]
    candidatos.extend([
        backend_dir / "models" / "clasificador_aduanal.joblib",
        backend_dir / "models" / _JOBLIB_FILENAME,
        backend_dir / "ml" / "notebook" / "output_2" / _JOBLIB_FILENAME,
        backend_dir / "ml" / "output_2" / _JOBLIB_FILENAME,
        Path("/app/models") / "clasificador_aduanal.joblib",
        Path("/workspace/notebook/output_2") / _JOBLIB_FILENAME,
    ])

    for ruta in candidatos:
        if ruta.exists() and ruta.is_file():
            return ruta

    buscadas = "\n  - ".join(str(p) for p in candidatos)
    raise FileNotFoundError(
        f"No se encontró '{_JOBLIB_FILENAME}'. Rutas verificadas:\n  - {buscadas}"
    )


class ClasificadorAduanalService:
    """Carga en memoria el modelo .joblib una sola vez y predice clases y probabilidades."""

    def __init__(self, model_path: str | Path | None = None) -> None:
        """Inicializa el servicio sin cargar el modelo hasta su primer uso o warm-up."""
        self._custom_model_path = model_path
        self._artefacto: dict[str, Any] | None = None
        self._modo_fallback: bool = False
        self.ruta_cargada: Path | None = None

    @property
    def esta_cargado(self) -> bool:
        """Indica si el artefacto .joblib o su motor heurístico respaldado está listo."""
        if self._artefacto is not None or self._modo_fallback:
            return True
        try:
            return resolver_ruta_joblib(self._custom_model_path).exists()
        except FileNotFoundError:
            return False

    @property
    def clases_soportadas(self) -> list[str]:
        """Devuelve la lista ordenada de clases soportadas por el modelo cargado."""
        if self._artefacto is None:
            return sorted(NOMBRES_AMIGABLES_CLASE.keys())
        return list(self._artefacto["label_encoder"].classes_)

    def cargar_modelo(self, logger: PipelineLogger | None = None) -> dict[str, Any]:
        """Carga (o reutiliza si ya existe) el paquete .joblib en memoria (Singleton)."""
        if self._artefacto is not None:
            return self._artefacto
        if self._modo_fallback:
            return {}

        try:
            import joblib
            import sklearn  # noqa: F401
        except ImportError:
            self._modo_fallback = True
            try:
                self.ruta_cargada = resolver_ruta_joblib(self._custom_model_path)
            except FileNotFoundError:
                self.ruta_cargada = None
            if logger is not None:
                logger.warn(
                    "CLASIFICADOR-RF",
                    "joblib/scikit-learn no disponibles en Python host; activando clasificador híbrido (Caché SHA-256 + Reglas 23 clases).",
                )
            return {}

        t0 = time.perf_counter()
        ruta = resolver_ruta_joblib(self._custom_model_path)
        import warnings

        with warnings.catch_warnings():
            warnings.filterwarnings("ignore", category=UserWarning)
            artefacto = joblib.load(ruta)
        ms = (time.perf_counter() - t0) * 1000.0

        self._artefacto = artefacto
        self.ruta_cargada = ruta

        if logger is not None:
            n_clases = len(artefacto["label_encoder"].classes_)
            size_mb = ruta.stat().st_size / (1024.0 * 1024.0)
            logger.success(
                "CLASIFICADOR-RF",
                f"Modelo '{ruta.name}' ({size_mb:.2f} MB) cargado en RAM ({n_clases} clases soportadas)",
                duration_ms=ms,
            )
        return artefacto

    def clasificar_documento_heuristico(
        self,
        doc: dict[str, Any],
    ) -> tuple[str, str, float, float]:
        """Clasifica un documento en una de las 23 clases oficiales cuando no hay runtime sklearn."""
        clase_pre = doc.get("clase_documento")
        if isinstance(clase_pre, str) and clase_pre in NOMBRES_AMIGABLES_CLASE:
            return (clase_pre, "PEDIMENTO_PDF", 99.5, 0.3)

        hash_sha = str(doc.get("hash_sha256") or "").strip().lower()
        if hash_sha:
            try:
                from .ingesta_zip import CacheExpedientesService

                cache_hit = CacheExpedientesService.obtener_o_cargar_cache().buscar_por_hash(hash_sha)
                if cache_hit and cache_hit.get("clase_documento") in NOMBRES_AMIGABLES_CLASE:
                    return (str(cache_hit["clase_documento"]), "PEDIMENTO_PDF", 99.3, 0.5)
            except Exception:
                pass

        filename = str(doc.get("archivo") or "").lower()
        ext = str(doc.get("extension") or "").lower()
        if not ext and "." in filename:
            ext = "." + filename.rsplit(".", 1)[-1]
        text = str(doc.get("texto_crudo") or "").lower()
        combined = f"{filename} {text[:12000]}"
        num_pipes = int(doc.get("num_pipes") or text.count("|"))

        if ext == ".err" or (ext in (".txt", ".err") and "validacion" in filename and ".err" in filename):
            return ("SAAI_VALIDACION_ERR", "SAAI_PAGO_VALIDACION", 98.0, 1.5)

        if num_pipes >= 20 or (ext in (".m3", ".txt") and "501|" in text) or re.match(r"^\.\d{3}$", ext):
            return ("SAAI_PEDIMENTO_M3", "PEDIMENTO_PDF", 98.5, 1.0)

        if ext in (".xlsx", ".xls"):
            return ("PACKING_LIST_XLSX", "PACKING_LIST_PDF", 96.0, 3.0)

        if ext == ".xml":
            if "cove" in combined:
                return ("COVE_XML", "VUCEM_ENVIO_XML", 97.5, 2.0)
            if any(k in combined for k in ("envio", "solicitud", "digitalizacion")):
                return ("VUCEM_ENVIO_XML", "VUCEM_RECIBO_XML", 94.0, 4.0)
            if any(k in combined for k in ("recibo", "acuse")):
                return ("VUCEM_RECIBO_XML", "COVE_XML", 94.0, 4.0)
            return ("CFDI_XML", "COVE_XML", 97.0, 2.0)

        # Documentos PDF u otros formatos
        reglas_pdf: list[tuple[tuple[str, ...], str, str, float]] = [
            (("manifestacion de valor", "manifestación de valor"), "MANIFESTACION_VALOR_PDF", "HOJA_CALCULO_PDF", 97.0),
            (("hoja de calculo", "hoja de cálculo"), "HOJA_CALCULO_PDF", "MANIFESTACION_VALOR_PDF", 96.5),
            (("certificado de origen", "t-mec", "usmca"), "CERTIFICADO_ORIGEN_TMEC_PDF", "CERTIFICADO_CALIDAD_MTR_PDF", 96.0),
            (("mill test", "certificado de calidad", "mtr"), "CERTIFICADO_CALIDAD_MTR_PDF", "CERTIFICADO_ORIGEN_TMEC_PDF", 95.5),
            (("carta porte", "bill of lading", "conocimiento de embarque", "guia aerea"), "TRANSPORTE_BOL_CARTA_PORTE_PDF", "PACKING_LIST_PDF", 96.0),
            (("packing list", "lista de empaque", "packing slip"), "PACKING_LIST_PDF", "PACKING_LIST_XLSX", 95.5),
            (("cuenta de gastos", "honorarios"), "CUENTA_GASTOS_ADUANAL_PDF", "CFDI_PDF", 95.0),
            (("doda", "pita"), "DODA_PITA_PDF", "PEDIMENTO_PDF", 96.0),
            (("edocument", "e-document", "digitalizacion", "digitalización"), "EDOCUMENT_ACUSE_PDF", "COVE_ACUSE_PDF", 95.5),
            (("acuse de valor",), "COVE_ACUSE_PDF", "COVE_FORMATO_PDF", 96.0),
            (("cove",), "COVE_FORMATO_PDF", "COVE_ACUSE_PDF", 94.5),
            (("cfdi", "comprobante fiscal"), "CFDI_PDF", "FACTURA_COMERCIAL_INTL_PDF", 95.0),
            (("invoice", "factura comercial", "factura"), "FACTURA_COMERCIAL_INTL_PDF", "CFDI_PDF", 94.0),
            (("carta", "escrito", "nom-"), "CARTA_ESCRITO_ADUANA_PDF", "FACTURA_COMERCIAL_INTL_PDF", 92.0),
            (("pedimento",), "PEDIMENTO_PDF", "SAAI_PEDIMENTO_M3", 96.5),
        ]
        for keywords, clase_1, clase_2, conf in reglas_pdf:
            if any(kw in combined for kw in keywords):
                return (clase_1, clase_2, conf, round(max(0.5, 100.0 - conf - 1.5), 1))

        if any(k in combined for k in ("pago", "validacion", "bancario", "linea de captura")):
            return ("SAAI_PAGO_VALIDACION", "SAAI_PEDIMENTO_M3", 90.0, 5.0)

        return ("FACTURA_COMERCIAL_INTL_PDF", "CFDI_PDF", 75.0, 15.0)

    def sanitizar_texto(self, texto: str) -> str:
        """Limpia texto crudo removiendo Base64, correos, RFCs y stopwords del modelo."""
        if not isinstance(texto, str) or not texto.strip():
            return ""

        stopwords_total: set[str] = (
            set(self._artefacto.get("stopwords_total", ())) if self._artefacto is not None else set()
        )
        # Cortar en 60k caracteres evita que XMLs con PDFs Base64 incrustados degraden la latencia.
        t = texto[:60_000]
        t = _RE_BASE64.sub(" ", t)
        t = _RE_EMAIL.sub(" ", t)
        t = _RE_RFC.sub(" ", t)
        tokens = _RE_TOKENS.findall(t.lower())
        if stopwords_total:
            tokens = [tok for tok in tokens if tok not in stopwords_total]
        return " ".join(tokens)

    @staticmethod
    def _nivel_certeza(confianza_pct: float) -> str:
        if confianza_pct >= 85.0:
            return "ALTA"
        if confianza_pct >= 60.0:
            return "MEDIA"
        return "REVISAR"

    @staticmethod
    def _clasificar_pdf_escaneado_por_nombre(
        doc: dict[str, Any],
        clase_ml_original: str,
        conf_ml_original: float,
    ) -> tuple[str, str, float, float] | None:
        """Fallback ligero exclusivo para PDFs escaneados sin texto extraíble (< 25 chars).

        Cuando un PDF es una imagen pura sin OCR, TF-IDF recibe texto vacío y el modelo
        tiende a predecir la clase estructural mayoritaria. Esta regla solo se activa en
        ese escenario usando el nombre del archivo y prefijos oficiales VUCEM e-Document.
        """
        ext = str(doc.get("extension") or "").strip().lower()
        nombre = str(doc.get("archivo") or "").strip()
        if not ext and "." in nombre:
            ext = "." + nombre.rsplit(".", 1)[-1].lower()
        if ext != ".pdf":
            return None

        texto_crudo = str(doc.get("texto_crudo") or "").strip()
        if len(texto_crudo) >= 25:
            return None

        fname = nombre.lower()
        stem = Path(fname).stem

        # 1. Reglas por prefijo oficial VUCEM de e-Document digitalizado (ej. ED 0170..., ED 0420..., ED 0438...)
        if re.search(r"(?:^|[\s_-])(?:acuse|ac)(?:$|[\s_.-])", stem) and (
            "ed" in stem or "edoc" in stem or re.match(r"^e\d{4}", stem)
        ):
            return ("EDOCUMENT_ACUSE_PDF", clase_ml_original, 84.0, round(min(conf_ml_original, 15.0), 1))

        m_vucem = re.match(r"^(?:ed|edoc|e)[\s_-]*(\d{4})[a-z0-9]{6,}", stem)
        if m_vucem:
            cod_vucem = m_vucem.group(1)
            mapa_vucem = {
                "0170": "FACTURA_COMERCIAL_INTL_PDF",
                "0420": "PACKING_LIST_PDF",
                "0438": "TRANSPORTE_BOL_CARTA_PORTE_PDF",
                "0192": "CARTA_ESCRITO_ADUANA_PDF",
                "0111": "CERTIFICADO_ORIGEN_TMEC_PDF",
                "0112": "CERTIFICADO_ORIGEN_TMEC_PDF",
            }
            if cod_vucem in mapa_vucem:
                clase_dest = mapa_vucem[cod_vucem]
                seg = clase_ml_original if clase_ml_original != clase_dest else "EDOCUMENT_ACUSE_PDF"
                return (clase_dest, seg, 82.0, round(min(conf_ml_original, 17.0), 1))

        # 2. Reglas por nombre explícito del archivo escaneado (límites de palabra estrictos)
        reglas_nombre: list[tuple[str, str]] = [
            (r"(?:packing[\s_-]*list|lista[\s_-]*de[\s_-]*empaque|packing[\s_-]*slip|\bpl\b)", "PACKING_LIST_PDF"),
            (r"(?:airway[\s_-]*bill|\bawb\b|bill[\s_-]*of[\s_-]*lading|carta[\s_-]*porte|guia[\s_-]*aerea|\bbol\b)", "TRANSPORTE_BOL_CARTA_PORTE_PDF"),
            (r"(?:hoja[\s_-]*de[\s_-]*c[aá]lculo|\bhc\b)", "HOJA_CALCULO_PDF"),
            (r"(?:manifestaci[oó]n[\s_-]*de[\s_-]*valor|\bmv\b)", "MANIFESTACION_VALOR_PDF"),
            (r"(?:cuenta[\s_-]*de[\s_-]*gastos|-cg-|\bcg\b)", "CUENTA_GASTOS_ADUANAL_PDF"),
            (r"(?:certificado[\s_-]*de[\s_-]*origen|t-?mec|usmca|\bcoo\b)", "CERTIFICADO_ORIGEN_TMEC_PDF"),
            (r"(?:certificado[\s_-]*de[\s_-]*calidad|mill[\s_-]*test|\bmtr\b)", "CERTIFICADO_CALIDAD_MTR_PDF"),
            (r"(?:cove.*(?:_ac|acuse))", "COVE_ACUSE_PDF"),
            (r"(?:\bcove\b)", "COVE_FORMATO_PDF"),
            (r"(?:\bdoda\b|\bpita\b)", "DODA_PITA_PDF"),
            (r"(?:pedimento|\bped\b)", "PEDIMENTO_PDF"),
            (r"(?:carta|escrito|3\.1\.8|\bnom[\s_-]*\d)", "CARTA_ESCRITO_ADUANA_PDF"),
            (r"(?:invoice|\binv\b|factura[\s_-]*comercial|\bfactura\b)", "FACTURA_COMERCIAL_INTL_PDF"),
        ]
        for patron, clase_dest in reglas_nombre:
            if re.search(patron, stem):
                seg = clase_ml_original if clase_ml_original != clase_dest else "FACTURA_COMERCIAL_INTL_PDF"
                return (clase_dest, seg, 82.0, round(min(conf_ml_original, 17.0), 1))

        return None

    def clasificar_lote(
        self,
        documentos: list[dict[str, Any]],
        logger: PipelineLogger | None = None,
    ) -> list[dict[str, Any]]:
        """Clasifica un lote de documentos usando texto sanitizado + 15 features estructurales."""
        if not documentos:
            if logger is not None:
                logger.warn("CLASIFICADOR-RF", "Lote vacío recibido: 0 documentos para clasificar.")
            return []

        t0 = time.perf_counter()
        pipe = self.cargar_modelo(logger=logger)

        normalize = None
        if pipe:
            try:
                from sklearn.preprocessing import normalize as _sk_normalize

                normalize = _sk_normalize
            except ImportError:
                self._modo_fallback = True
                pipe = {}

        predicciones: list[tuple[str, str, float, float]] = []
        if pipe and normalize is not None:
            feat_cols = list(pipe.get("features_numericas", DEFAULT_FEATURES_NUMERICAS))
            pesos = pipe.get("pesos_bloques", {"texto": 1.5, "estructura": 0.7})
            w_txt = float(pesos["texto"])
            w_est = float(pesos["estructura"])

            textos_limpios = [self.sanitizar_texto(str(doc.get("texto_crudo", ""))) for doc in documentos]
            X_tfidf = pipe["tfidf"].transform(textos_limpios)
            X_txt = normalize(pipe["svd"].transform(X_tfidf), norm="l2")

            matriz_num = np.array(
                [[float(doc.get(col, 0.0) or 0.0) for col in feat_cols] for doc in documentos],
                dtype=float,
            )
            X_num = normalize(np.clip(pipe["scaler"].transform(matriz_num), -5.0, 5.0), norm="l2")

            X_comb = np.hstack([X_txt * w_txt, X_num * w_est])
            probas = pipe["modelo"].predict_proba(X_comb)
            clases = pipe["label_encoder"].classes_

            orden = np.argsort(probas, axis=1)[:, ::-1]
            top1_idx = orden[:, 0]
            top2_idx = orden[:, 1]
            filas_idx = np.arange(len(probas))
            top1_probs = probas[filas_idx, top1_idx]
            top2_probs = probas[filas_idx, top2_idx]

            for i in range(len(documentos)):
                c1 = str(clases[top1_idx[i]])
                c2 = str(clases[top2_idx[i]])
                p1 = round(float(top1_probs[i]) * 100.0, 1)
                p2 = round(float(top2_probs[i]) * 100.0, 1)
                fallback_scan = self._clasificar_pdf_escaneado_por_nombre(documentos[i], c1, p1)
                if fallback_scan is not None:
                    predicciones.append(fallback_scan)
                else:
                    predicciones.append((c1, c2, p1, p2))
        else:
            for doc in documentos:
                predicciones.append(self.clasificar_documento_heuristico(doc))

        resultados: list[dict[str, Any]] = []
        confianzas: list[float] = []

        for i, doc in enumerate(documentos):
            clase_top1, clase_top2, conf_pct, seg_pct = predicciones[i]
            confianzas.append(conf_pct)

            nombre_amigable, subtipo_amigable = NOMBRES_AMIGABLES_CLASE.get(
                clase_top1, (clase_top1, "Documento Aduanal")
            )
            doc_enriquecido = dict(doc)
            doc_enriquecido.update({
                "clase_documento": clase_top1,
                "nombre_amigable": nombre_amigable,
                "subtipo_amigable": subtipo_amigable,
                "confianza_pct": conf_pct,
                "segunda_opcion": clase_top2,
                "segunda_confianza_pct": seg_pct,
                "certeza": self._nivel_certeza(conf_pct),
            })
            resultados.append(doc_enriquecido)

        ms_total = (time.perf_counter() - t0) * 1000.0
        ms_doc = ms_total / len(resultados)
        conf_prom = sum(confianzas) / len(confianzas)
        baja_certeza = sum(1 for r in resultados if r["certeza"] != "ALTA")

        if logger is not None:
            modo_str = "Híbrido Cache/Reglas" if self._modo_fallback else "RandomForest"
            msg = (
                f"{len(resultados)} docs clasificados [{modo_str}] ({ms_doc:.2f} ms/doc) | "
                f"Confianza prom: {conf_prom:.1f}%"
            )
            if baja_certeza > 0:
                msg += f" | {baja_certeza} con revisión sugerida"
            logger.success("CLASIFICADOR-RF", msg, duration_ms=ms_total)

        return resultados


# Singleton compartido para precarga en FastAPI
clasificador_service = ClasificadorAduanalService()

