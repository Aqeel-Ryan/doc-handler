"""Port-name and carrier port-code aliases (registry/port_aliases.yaml).

Used only when a Port of Loading is printed without a bracketed 5-letter
UN/LOCODE. Override the path with MARSA_PORT_ALIASES."""

import os
import re
from dataclasses import dataclass, field
from functools import cache
from pathlib import Path

import yaml

PORT_ALIASES_FILE = Path(__file__).resolve().parents[3] / "registry" / "port_aliases.yaml"
PORT_ALIASES_ENV = "MARSA_PORT_ALIASES"

LOCODE_RE = re.compile(r"^[A-Z]{5}$")
TAGS = frozenset({"verified", "unverified", "estimated"})


def normalise_port_name(raw: str) -> str:
    return re.sub(r"\s+", " ", raw).strip().upper()


@dataclass(frozen=True)
class PortAliases:
    names: dict[str, str] = field(default_factory=dict)  # normalised name -> LOCODE
    carrier_codes: dict[str, dict[str, str]] = field(default_factory=dict)  # carrier -> code -> LOCODE

    def by_name(self, name: str) -> str | None:
        return self.names.get(normalise_port_name(name))

    def by_carrier_code(self, carrier: str | None, code: str) -> str | None:
        return self.carrier_codes.get(carrier or "", {}).get(code.upper())


def _parse_entry(where: str, raw: object) -> str:
    if not isinstance(raw, dict):
        raise ValueError(f"{where} must be a mapping with `locode` and `tag`")
    locode, tag = raw.get("locode"), raw.get("tag")
    if not isinstance(locode, str) or not LOCODE_RE.match(locode):
        raise ValueError(f"{where}: locode must be 5 uppercase letters, got {locode!r}")
    if tag not in TAGS:
        raise ValueError(f"{where}: tag must be one of {sorted(TAGS)}, got {tag!r}")
    return locode


def load_port_aliases(path: Path) -> PortAliases:
    if not path.exists():
        raise FileNotFoundError(f"port aliases registry not found: {path}")
    data = yaml.safe_load(path.read_text()) or {}
    names = {
        normalise_port_name(str(name)): _parse_entry(f"{path}: names.{name}", raw)
        for name, raw in (data.get("names") or {}).items()
    }
    carrier_codes = {
        str(carrier).lower(): {
            str(code).upper(): _parse_entry(f"{path}: carrier_codes.{carrier}.{code}", raw)
            for code, raw in (codes or {}).items()
        }
        for carrier, codes in (data.get("carrier_codes") or {}).items()
    }
    return PortAliases(names=names, carrier_codes=carrier_codes)


@cache
def default_port_aliases() -> PortAliases:
    """The process-wide alias table, read once."""
    return load_port_aliases(Path(os.environ.get(PORT_ALIASES_ENV) or PORT_ALIASES_FILE))
