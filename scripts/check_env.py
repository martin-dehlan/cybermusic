#!/usr/bin/env python3
# skills@c6f9609 (managed by skills/sync.sh, edit it there)
"""Env guard: no secret in a value a client can read, no secret left in a file a script wrote.

The rules are git-workflow, references/env-files.md. Values are never printed: a finding names
the file, the line, the variable and the kind of secret.

Usage: python3 scripts/check_env.py [--process-env] [--no-files]
       python3 scripts/check_env.py --names NAME[,NAME...] (--in FILE | --process-env)
       run from the app root (the folder with package.json or pubspec.yaml)
  --names        only check that these names are set (not empty, as dotenv reads it) in FILE, or
                 in the environment with --process-env: the check after the owner filled in
                 values. Prints set / missing / empty per name, never a value; a missing name
                 with a second spelling in the file says so (MAIL_TOKEN asked, MAIL_TOKEN_SECRET set).
  --process-env  also check this process's environment: the build step runs it this way, so a
                 secret set in the host for a client variable stops the build before it is inlined
  --no-files     skip rule 2 (the build image has no local files to scan)

Rules:
  1. A client value holds no secret. Client values: every NEXT_PUBLIC_, VITE_, EXPO_PUBLIC_ and
     PUBLIC_ variable in the app's env files (and, with --process-env, the environment), and every
     variable of an env file a mobile app bundles as an asset (listed under pubspec.yaml assets).
  2. No git-ignored file outside the env files holds a secret: a seed or token script prints a
     created credential once and writes it nowhere (no *.seed-output, log or JSON dump). Key
     files are left alone where they are meant to sit: *.p8, *.p12, *.pem, *.key, *.jks,
     *.keystore, key.properties, service-account JSON, and anything under secrets/ or credentials/.
Secret shapes: sk_ / rk_ (payment secret and restricted keys), sk- (AI provider keys), whsec_ (webhook secrets),
sb_secret_, a JWT whose role is service_role, a PEM private key.

Exit 0: clean (--names: every name set). Exit 1: findings. Exit 2: not an app root, or git is missing.
"""

import base64
import json
import os
import re
import subprocess
import sys

CLIENT_PREFIX = re.compile(r"^(NEXT_PUBLIC_|VITE_|EXPO_PUBLIC_|PUBLIC_)")
KEY_LINE = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$")
B = r"(?<![A-Za-z0-9_-])"   # a shape starts a token: my_sk_settings, sk-learn-x are words
SHAPES = [
    ("a secret API key (sk_)", re.compile(B + r"sk_(live|test)_[A-Za-z0-9]{10,}|" + B + r"sk_[A-Za-z0-9]{20,}")),
    ("an AI provider key (sk-)", re.compile(B + r"sk-(ant-|proj-)?(?=[A-Za-z0-9_-]*[0-9])[A-Za-z0-9_-]{20,}")),
    ("a restricted API key (rk_)", re.compile(B + r"rk_(live|test)_[A-Za-z0-9]{10,}")),
    ("a webhook secret (whsec_)", re.compile(B + r"whsec_[A-Za-z0-9+/=]{16,}")),
    ("a Supabase secret key (sb_secret_)", re.compile(B + r"sb_secret_[A-Za-z0-9_-]{8,}")),
    ("a private key (PEM)", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
]
JWT = re.compile(r"eyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}")
SKIP_DIRS = {"node_modules", ".git", ".next", ".open-next", ".wrangler", ".dart_tool", "build", "dist",
             "out", "coverage", "Pods", ".gradle", ".turbo", ".vercel", ".claude"}
# Where keys are meant to sit (the gitignore template's signing, service-account and secrets
# rows): rule 2 leaves them alone, they are key files by design.
KEY_DIRS = {"secrets", "credentials"}
KEY_FILE = re.compile(r"(\.(p8|p12|pem|key|jks|keystore|mobileprovision)$|^key\.properties$|"
                      r"service-?account.*\.json$|-service-account\.json$)", re.I)
MAX_BYTES = 1_000_000
# git's own variables point a command at another work tree: a hook in a linked worktree gets
# GIT_DIR, and git ls-files from an app subfolder would then list nothing
GIT_ENV = {k: v for k, v in os.environ.items() if k not in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX")}


def secret_kind(value):
    for kind, rx in SHAPES:
        if rx.search(value):
            return kind
    for m in JWT.finditer(value):
        part = m.group(1) + "=" * (-len(m.group(1)) % 4)
        try:
            claims = json.loads(base64.urlsafe_b64decode(part))
        except (ValueError, json.JSONDecodeError):
            continue
        if isinstance(claims, dict) and claims.get("role") == "service_role":
            return "a service_role JWT"
    return None


def env_file(name):
    """An env file the standard keeps local: .env, .env.*, .dev.vars, .dev.vars.* (not the examples)."""
    return ((name == ".env" or name.startswith(".env.") or name == ".dev.vars"
             or name.startswith(".dev.vars."))) and not name.endswith(".example")


def read_lines(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read().splitlines()
    except OSError:
        return []


def bundled_env_files():
    """Env files a mobile app ships as assets: pubspec.yaml lines under assets: naming .env*."""
    found = set()
    for line in read_lines("pubspec.yaml"):
        m = re.match(r"^\s*-\s*['\"]?(\.env[^'\"\s#]*)", line)
        if m and env_file(os.path.basename(m.group(1))):
            found.add(m.group(1))
    return found


ENV_NAME = re.compile(r"^[A-Z][A-Z0-9_]*$")


def close(asked, have):
    """Names in the file that extend or shorten the asked one at a `_` (MAIL_TOKEN_SECRET for
    MAIL_TOKEN, and the other way round): a second spelling, not a sibling like MAIL_FROM."""
    return sorted(h for h in have if h != asked and ENV_NAME.match(h)
                  and (h.startswith(asked + "_") or asked.startswith(h + "_")))


def dotenv_values(path):
    """NAME -> value as dotenv reads it: export, quotes, an inline # comment after an unquoted
    value, a quoted value over several lines (its inner lines are not names)."""
    values, lines, i = {}, read_lines(path), 0
    while i < len(lines):
        m = KEY_LINE.match(lines[i])
        i += 1
        if not m:
            continue
        raw = m.group(2)
        if raw[:1] in ("'", '"'):
            q, body, j = raw[0], raw[1:], i
            while q not in body and j < len(lines):   # a value that goes on to later lines
                body += "\n" + lines[j]
                j += 1
            if q in body:
                value, i = body.split(q, 1)[0], j
            else:                                     # never closed: dotenv keeps the one line
                value = raw[1:]
        else:
            value = re.split(r"(?:^|\s)#", raw, maxsplit=1)[0]
        values[m.group(1)] = value.strip()
    return values


def check_names(names, source, from_env):
    if from_env:
        values, where = dict(os.environ), "the environment"
    else:
        if not os.path.isfile(source):
            print(f"check_env: {source} not found", file=sys.stderr)
            return 2
        values, where = dotenv_values(source), source
    bad = 0
    for name in names:
        if values.get(name, "").strip():
            print(f"  set      {name}")
            continue
        bad += 1
        state = "empty   " if name in values else "missing "
        near = [] if from_env else close(name, values)
        if len(near) == 1:
            hint = f" ({where} has {near[0]}: rename it to {name})"
        elif near:
            hint = f" ({where} has {', '.join(near)}: did you mean one of them?)"
        else:
            hint = ""
        print(f"  {state} {name} in {where}{hint}")
    print(f"check_env: {len(names) - bad} of {len(names)} names set in {where} (values not shown)")
    return 1 if bad else 0


def main(argv):
    # A finding holds "→". A Windows pipe encodes with the ANSI code page (cp1252), where print
    # then raises UnicodeEncodeError: exit 1 and a traceback, no finding. UTF-8 everywhere.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    opts, flags, names, source = list(argv), set(), [], None
    while opts:
        a = opts.pop(0)
        if a in ("--names", "--in"):
            if not opts or opts[0].startswith("--"):
                print(f"check_env: {a} needs a value", file=sys.stderr)
                return 2
            v = opts.pop(0)
            if a == "--names":
                names += [n.strip() for n in v.split(",") if n.strip()]
            elif source is not None:
                print("check_env: --in is given twice", file=sys.stderr)
                return 2
            else:
                source = v
            flags.add(a)
        elif a in ("--process-env", "--no-files"):
            flags.add(a)
        else:
            print(f"check_env: unknown option {a}", file=sys.stderr)
            return 2
    if not (os.path.isfile("package.json") or os.path.isfile("pubspec.yaml")):
        print("check_env: run from the app root (package.json or pubspec.yaml)", file=sys.stderr)
        return 2
    if "--names" in flags:
        if not names or "--no-files" in flags or (("--in" in flags) == ("--process-env" in flags)):
            print("check_env: --names takes names, and one of --in FILE or --process-env", file=sys.stderr)
            return 2
        return check_names(names, source, "--process-env" in flags)
    if "--in" in flags:
        print("check_env: --in only goes with --names", file=sys.stderr)
        return 2

    findings = []
    bundled = bundled_env_files()
    local = sorted(n for n in os.listdir(".") if env_file(n) and os.path.isfile(n))

    # 1: client values hold no secret
    for name in local:
        whole_file_client = name in bundled
        for n, line in enumerate(read_lines(name), 1):
            m = KEY_LINE.match(line)
            if not m:
                continue
            key, value = m.group(1), m.group(2).strip("'\"")
            if not (whole_file_client or CLIENT_PREFIX.match(key)):
                continue
            kind = secret_kind(value)
            if kind:
                where = "bundled into the app" if whole_file_client else "inlined into the client"
                findings.append(f"{name}:{n}: {key} holds {kind}, and {where} → move it to a server-only name "
                                f"(rotate it first if it was ever built or deployed)")
    if "--process-env" in flags:
        for key in sorted(os.environ):
            if CLIENT_PREFIX.match(key):
                kind = secret_kind(os.environ[key])
                if kind:
                    findings.append(f"environment: {key} holds {kind}, and the build inlines it into the client → "
                                    f"set the secret under a server-only name in the host and rotate it")

    # 2: no secret in a git-ignored file outside the env files
    if "--no-files" not in flags:
        try:
            out = subprocess.run(["git", "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"],
                                 capture_output=True, check=True, env=GIT_ENV).stdout.decode("utf-8", "replace")
        except (OSError, subprocess.CalledProcessError):
            print("check_env: git ls-files failed (not a git repo?)", file=sys.stderr)
            return 2
        paths = set()
        for entry in filter(None, out.split("\0")):
            if entry.endswith("/"):
                if set(entry.rstrip("/").split("/")) & (SKIP_DIRS | KEY_DIRS):
                    continue
                for base, dirs, files in os.walk(entry):
                    dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
                    paths.update(os.path.join(base, f).replace(os.sep, "/") for f in files)
            elif not set(entry.split("/")[:-1]) & SKIP_DIRS:
                paths.add(entry)
        for p in sorted(paths):
            name = os.path.basename(p)
            if env_file(name) or KEY_FILE.search(name) or set(p.split("/")[:-1]) & KEY_DIRS:
                continue
            try:
                if os.path.getsize(p) > MAX_BYTES:
                    continue
                with open(p, "rb") as f:
                    data = f.read()
            except OSError:
                continue
            if b"\0" in data[:4096]:
                continue
            for n, line in enumerate(data.decode("utf-8", "replace").splitlines(), 1):
                kind = secret_kind(line)
                if kind:
                    findings.append(f"{p}:{n}: holds {kind} in a file outside the env files → delete the file; "
                                    f"a script prints a created credential once and writes it nowhere")
                    break

    if findings:
        print(f"check_env: {len(findings)} finding(s) (values not shown)")
        for f in findings:
            print(f"  {f}")
        return 1
    print("check_env: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
