"""Jev calling config from config/jev.toml (override the path with MARSA_JEV_CONFIG)."""

import os
import tomllib
from dataclasses import dataclass
from functools import cache
from pathlib import Path

CONFIG_FILE = Path(__file__).resolve().parents[3] / "config" / "jev.toml"
CONFIG_ENV = "MARSA_JEV_CONFIG"


@dataclass(frozen=True)
class JevConfig:
    model: str
    rpm: float
    max_wait_seconds: float
    timeout_seconds: float
    max_retries: int


def read_jev_config(path: Path) -> JevConfig:
    """Parse and validate one config file. A missing file or key fails loudly
    rather than falling back to a guessed default."""
    if not path.exists():
        raise FileNotFoundError(f"Jev config not found: {path}")
    table = tomllib.loads(path.read_text()).get("jev", {})
    try:
        config = JevConfig(
            model=str(table["model"]),
            rpm=float(table["rpm"]),
            max_wait_seconds=float(table["max_wait_seconds"]),
            timeout_seconds=float(table["timeout_seconds"]),
            max_retries=int(table["max_retries"]),
        )
    except KeyError as exc:
        raise ValueError(f"{path}: [jev] is missing {exc.args[0]!r}") from None
    if config.rpm <= 0:
        raise ValueError(f"{path}: [jev] rpm must be > 0, got {config.rpm}")
    if config.max_wait_seconds < 0:
        raise ValueError(f"{path}: [jev] max_wait_seconds must be >= 0, got {config.max_wait_seconds}")
    if config.timeout_seconds <= 0:
        raise ValueError(f"{path}: [jev] timeout_seconds must be > 0, got {config.timeout_seconds}")
    if config.max_retries < 0:
        raise ValueError(f"{path}: [jev] max_retries must be >= 0, got {config.max_retries}")
    return config


@cache
def load_jev_config() -> JevConfig:
    """The process-wide config, read once."""
    return read_jev_config(Path(os.environ.get(CONFIG_ENV) or CONFIG_FILE))
