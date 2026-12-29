#!/usr/bin/env python3
"""Copy CeeVee's help articles here from the CeeVee repo, where they are written (docs/help).

Run it for each CeeVee release, from a CeeVee checkout, so ceevee.jobs/help describes the version people can download:

  python3 ceeveejobs/sync_help.py ../CeeVee v0.2.18

The second argument is any git ref. Do not edit ceeveejobs/help/ by hand: the next run replaces it.
"""
import os, subprocess, sys

DEST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "help")


def main(repo, ref):
    def git(*a):
        return subprocess.run(["git", "-C", repo, *a], check=True, capture_output=True, text=True).stdout
    names = [n for n in git("ls-tree", "--name-only", ref, "docs/help/").split() if n.endswith(".md") and not n.endswith("README.md")]
    if len(names) < 30:
        raise SystemExit(f"only {len(names)} articles at {ref}")
    os.makedirs(DEST, exist_ok=True)
    for f in os.listdir(DEST):
        os.remove(os.path.join(DEST, f))
    for n in names:
        open(os.path.join(DEST, os.path.basename(n)), "w").write(git("show", f"{ref}:{n}"))
    print(f"{len(names)} articles copied from {ref}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(*sys.argv[1:])
