"""Build synthetic archives locally for the account and agent import contracts."""
import io
import json
import tarfile
import zipfile
from pathlib import Path

fixtures = Path(__file__).resolve().parents[1] / "fixtures"
fixtures.mkdir(exist_ok=True)
(fixtures / "note.txt").write_bytes(b'hello from a fixture\n')
(fixtures / "logins.csv").write_bytes(b'name,url,username,password\nExample,https://example.test,ada,fake-password-1\nPlain,http://plain.test,ada,fake-password-2\nShop,https://shop.test,ada,fake-password-3\n')
(fixtures / "agent-home/.openclaw/workspace").mkdir(parents=True, exist_ok=True)
(fixtures / "agent-home/.openclaw/workspace/SOUL.md").write_bytes(b'# Working instructions\n\nUse short notes for this sample workspace.\n')

date = "2026-01-01T00:00:00.000Z"
manifest = {
    "format": "rakazo-account-export",
    "version": 1,
    "exportedAt": date,
    "user": {"name": "Example User", "email": "test@example.test", "timezone": None},
    "spaces": [{"id": "fixture-space", "name": "Saved Space", "createdAt": date}],
}
with zipfile.ZipFile(fixtures / "account-backup.zip", "w") as archive:
    archive.writestr("manifest.json", json.dumps(manifest, separators=(",", ":")))
    archive.writestr("spaces/fixture-space/records.jsonl", "")

with tarfile.open(fixtures / "assistant-backup.tar.gz", "w:gz") as archive:
    for name, body in (("IDENTITY.md", b"- **Name:** Pebble\n"), ("SOUL.md", b"Calm and direct.\n")):
        entry = tarfile.TarInfo(f".openclaw/workspace/{name}")
        entry.size = len(body)
        archive.addfile(entry, io.BytesIO(body))
