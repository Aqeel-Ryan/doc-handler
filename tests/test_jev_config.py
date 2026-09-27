"""config/jev.toml loading and validation."""

import pytest

from marsa.extract import jev_config
from marsa.extract.jev_config import JevConfig, load_jev_config, read_jev_config

VALID = """
[jev]
model = "jev-latest"
rpm = 0.5
max_wait_seconds = 10
timeout_seconds = 5
max_retries = 0
"""


@pytest.fixture(autouse=True)
def fresh_cache():
    load_jev_config.cache_clear()
    yield
    load_jev_config.cache_clear()


def test_committed_config_loads():
    config = read_jev_config(jev_config.CONFIG_FILE)
    assert config.model == "jev-latest"
    assert config.rpm == 1200
    assert config.max_retries >= 0


def test_env_override(monkeypatch, tmp_path):
    path = tmp_path / "jev.toml"
    path.write_text(VALID)
    monkeypatch.setenv(jev_config.CONFIG_ENV, str(path))
    assert load_jev_config() == JevConfig("jev-latest", 0.5, 10.0, 5.0, 0)


def test_missing_file(tmp_path):
    with pytest.raises(FileNotFoundError):
        read_jev_config(tmp_path / "nope.toml")


@pytest.mark.parametrize(
    ("old", "new", "message"),
    [
        ("rpm = 0.5", "rpm = 0", "rpm"),
        ("rpm = 0.5", "rpm = -3", "rpm"),
        ("max_wait_seconds = 10", "max_wait_seconds = -1", "max_wait_seconds"),
        ("timeout_seconds = 5", "timeout_seconds = 0", "timeout_seconds"),
        ("max_retries = 0", "max_retries = -1", "max_retries"),
        ("rpm = 0.5\n", "", "rpm"),
    ],
)
def test_invalid_values(tmp_path, old, new, message):
    path = tmp_path / "jev.toml"
    path.write_text(VALID.replace(old, new))
    with pytest.raises(ValueError, match=message):
        read_jev_config(path)
