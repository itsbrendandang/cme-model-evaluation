"""Local OAuth profiles for OpenAI's documented ChatGPT plan usage flow."""
import argparse
import base64
from contextlib import contextmanager
import fcntl
import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen
import uuid
import webbrowser

AUTH = "https://auth.openai.com"
RESOURCE = "https://api.openai.com/v1"
SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
PLAN_SCOPE = "chatgpt.tokens.use.direct"


@contextmanager
def profile(name):
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", name):
        raise ValueError("Invalid ChatGPT profile name")
    root = Path(os.environ.get("CME_CHATGPT_DIR", "~/.config/cme/chatgpt")).expanduser()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    if root.stat().st_mode & 0o077:
        raise ValueError("The ChatGPT profile directory must be owner-only (chmod 700)")
    with (root / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield root, root / (name + ".json")


def save(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as file:
        temporary = Path(file.name)
        try:
            json.dump(data, file)
            file.flush()
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def token_request(**fields):
    data = urlencode({"resource": RESOURCE, **fields}).encode()
    try:
        with urlopen(Request(AUTH + "/api/accounts/oauth/token", data=data), timeout=30) as response:
            return json.load(response)
    except HTTPError as exc:
        raise ValueError(f"ChatGPT authorization failed (HTTP {exc.code}). Sign in again.") from None


def update_tokens(record, tokens):
    scope = tokens.get("scope", record.get("scope", ""))
    if not {PLAN_SCOPE, "resource.invoke"}.issubset(scope.split()):
        raise ValueError("ChatGPT plan usage was not granted")
    return {**record, "scope": scope, "access_token": tokens["access_token"],
            "refresh_token": tokens.get("refresh_token", record.get("refresh_token")),
            "expires_at": time.time() + int(tokens["expires_in"])}


def access_token(name):
    mounted = Path("/run/secrets/plan_access")
    if mounted.is_file():
        return mounted.read_text().strip()
    with profile(name) as (_, path):
        if not path.exists():
            raise ValueError("Run chatgpt_auth.py login on the host first")
        record = json.loads(path.read_text())
        if record["expires_at"] <= time.time() + 60:
            record = update_tokens(record, token_request(
                grant_type="refresh_token", client_id=record["client_id"],
                refresh_token=record["refresh_token"]))
            save(path, record)
        return record["access_token"]


def authorize(host_id, previous):
    state, nonce, verifier = (secrets.token_urlsafe(48) for _ in range(3))
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    callback = {}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_GET(self):
            url = urlsplit(self.path)
            params = {key: values[0] for key, values in parse_qs(url.query).items() if len(values) == 1}
            valid = url.path == "/auth/callback" and secrets.compare_digest(params.get("state", ""), state)
            if valid:
                callback.update(params)
            self.send_response(200 if valid else 400)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(b"Return to Cancer Model Evaluation." if valid else b"Invalid OAuth callback.")

    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        redirect = f"http://127.0.0.1:{server.server_port}/auth/callback"
        params = {"client_id": previous.get("client_id", "dynamic_agent_client"),
                  "ext_agent_host_id": host_id, "response_type": "code", "redirect_uri": redirect,
                  "scope": SCOPES, "resource": RESOURCE, "state": state, "nonce": nonce,
                  "code_challenge": challenge, "code_challenge_method": "S256"}
        if previous:
            params["id_token_hint"] = previous["id_token"]
        else:
            params["agent_name_hint"] = "Cancer Model Evaluation"
        url = AUTH + "/api/accounts/authorize?" + urlencode(params)
        if not webbrowser.open(url):
            raise ValueError("Could not open the system browser")
        expires = time.monotonic() + 180
        server.timeout = 1
        while not callback and time.monotonic() < expires:
            server.handle_request()
    if callback.get("error") or not callback.get("code"):
        raise ValueError("ChatGPT authorization declined or expired")
    client_id = callback.get("client_id", previous.get("client_id"))
    if not client_id or client_id == "dynamic_agent_client" or (previous and client_id != previous["client_id"]):
        raise ValueError("Unexpected OAuth client registration")
    tokens = token_request(grant_type="authorization_code", client_id=client_id,
                           code=callback["code"], code_verifier=verifier, redirect_uri=redirect)
    return client_id, nonce, tokens


def login(name):
    import jwt

    with profile(name) as (root, path):
        host_path = root / "_host"
        if not host_path.exists():
            save(host_path, "urn:uuid:" + str(uuid.uuid4()))
        previous = json.loads(path.read_text()) if path.exists() else {}
        client_id, nonce, tokens = authorize(json.loads(host_path.read_text()), previous)
        with urlopen(AUTH + "/.well-known/openid-configuration", timeout=15) as response:
            discovery = json.load(response)
        jwks = discovery["jwks_uri"]
        if not jwks.startswith(AUTH + "/"):
            raise ValueError("Unexpected OpenAI signing key endpoint")
        id_token = tokens["id_token"]
        key = jwt.PyJWKClient(jwks, timeout=15).get_signing_key_from_jwt(id_token)
        claims = jwt.decode(id_token, key.key, algorithms=["RS256"], audience=client_id, issuer=AUTH,
                            options={"require": ["exp", "iss", "aud", "sub", "nonce"]})
        if claims["nonce"] != nonce or (previous and claims["sub"] != previous["sub"]):
            raise ValueError("ChatGPT account verification failed")
        record = update_tokens({"client_id": client_id, "id_token": id_token, "sub": claims["sub"],
                                "email": claims.get("email")}, tokens)
        if not record["refresh_token"]:
            raise ValueError("OpenAI did not return a renewable session")
        save(path, record)
        print(f"Connected ChatGPT profile {name}")


def list_models(name):
    from model_providers import NoRedirect, read_json
    from urllib.request import build_opener

    request = Request(RESOURCE + "/models", headers={
        "Authorization": "Bearer " + access_token(name)})
    with build_opener(NoRedirect()).open(request, timeout=30) as response:
        available = read_json(response)["models"]
    print(json.dumps([{"id": entry["slug"], "name": entry["display_name"]}
                      for entry in available if entry.get("visibility") == "list"], indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["login", "models"])
    parser.add_argument("--profile", default="default")
    args = parser.parse_args()
    try:
        (login if args.command == "login" else list_models)(args.profile)
    except Exception:
        parser.exit(1, "ChatGPT command failed. Check consent, network access, and the local profile directory.\n")
