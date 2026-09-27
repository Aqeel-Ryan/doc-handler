import pytest

from marsa.extract.port_aliases import PORT_ALIASES_FILE, load_port_aliases


def test_real_aliases_load():
    aliases = load_port_aliases(PORT_ALIASES_FILE)
    assert aliases.by_name(" jebel  ali ") == "AEJEA"
    assert aliases.by_carrier_code("msc", "jea") == "AEJEA"
    assert aliases.by_carrier_code(None, "JEA") is None


@pytest.mark.parametrize(
    ("body", "message"),
    [
        ("names:\n  X: {locode: aejea, tag: verified}\n", "locode"),
        ("names:\n  X: {locode: AEJEA, tag: sure}\n", "tag"),
        ("carrier_codes:\n  msc:\n    JEA: AEJEA\n", "mapping"),
    ],
)
def test_loader_rejects_bad_data(tmp_path, body, message):
    path = tmp_path / "ports.yaml"
    path.write_text(body)
    with pytest.raises(ValueError, match=message):
        load_port_aliases(path)
