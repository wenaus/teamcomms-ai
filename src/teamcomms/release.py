"""The installed release: its version, the commit it came from, and release comparisons.

The service and the connector ship in one package. The release a service runs is the
release its connectors should run, so a service needs no separate release setting.
"""

from functools import lru_cache
from importlib import metadata
import json
import subprocess
from urllib.parse import unquote, urlsplit

from . import __version__

REPOSITORY = "https://github.com/wenaus/teamcomms-ai.git"


def numbers(version):
    """The version as comparable numbers; a blank or unreleased version precedes every release."""
    try:
        return tuple(int(part) for part in version.split("."))
    except ValueError:
        return ()


def behind(version, release):
    return numbers(version or "") < numbers(release or "")


def source():
    """The installer's record of where the package came from (PEP 610), or an empty record."""
    try:
        return json.loads(metadata.distribution("teamcomms-ai").read_text("direct_url.json") or "{}")
    except metadata.PackageNotFoundError:
        return {}


def checkout():
    """The source checkout of an editable installation, or an empty string."""
    record = source()
    if not record.get("dir_info", {}).get("editable"):
        return ""
    return unquote(urlsplit(record["url"]).path)


@lru_cache(maxsize=1)
def commit():
    """The commit this process runs, read once at its start; empty when the installation has no record."""
    directory = checkout()
    if not directory:
        return source().get("vcs_info", {}).get("commit_id", "")
    result = subprocess.run(["git", "-C", directory, "rev-parse", "HEAD"], capture_output=True, text=True)
    return result.stdout.strip() if result.returncode == 0 else ""


def release():
    return {"version": __version__, "commit": commit()}
