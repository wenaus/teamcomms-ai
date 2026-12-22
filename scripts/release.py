"""Make a release: set the version, commit, tag and push it in one step.

    python3 scripts/release.py 0.2.1

A release is what connectors install. Services announce it to connectors once they run it.
Make one for every change under src/teamcomms/connectors; a change to the service alone
needs no release, and connectors are then not asked to update.
"""

import argparse
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "src/teamcomms/__init__.py"
VERSION = re.compile(r'__version__ = "([^"]+)"')
INSTALL = ROOT / "docs/connectors.md"  # Its installation command names the release.


def git(*arguments):
    return subprocess.run(["git", "-C", str(ROOT), *arguments], check=True, text=True, capture_output=True).stdout.strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("version", help="The new version, as MAJOR.MINOR.PATCH")
    version = parser.parse_args().version
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise SystemExit("The version must be MAJOR.MINOR.PATCH")
    tag, text = "v" + version, SOURCE.read_text()
    present = VERSION.search(text)[1]
    if [int(p) for p in version.split(".")] < [int(p) for p in present.split(".")]:
        raise SystemExit(f"{version} precedes the present version {present}")
    if git("status", "--porcelain"):
        raise SystemExit("Commit the pending changes first")
    if git("branch", "--show-current") != "main":
        raise SystemExit("Releases are made from main")
    git("pull", "--ff-only", "--quiet")
    if git("ls-remote", "--tags", "origin", tag):
        raise SystemExit(f"{tag} is already released")
    if version != present:
        SOURCE.write_text(VERSION.sub(f'__version__ = "{version}"', text))
        INSTALL.write_text(re.sub(r"(teamcomms-ai\.git@v)\d+\.\d+\.\d+", rf"\g<1>{version}", INSTALL.read_text()))
        git("commit", "--quiet", "-am", f"Release {version}")
    git("tag", "-a", tag, "-m", f"TeamComms {version}")
    git("push", "--atomic", "--quiet", "origin", "main", tag)
    print(f"Released {tag} at {git('rev-parse', '--short', 'HEAD')}")


if __name__ == "__main__":
    main()
