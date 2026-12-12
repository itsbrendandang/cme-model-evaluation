"""Inference adapters. Credentials stay outside review data."""
import json
import os
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

PROVIDERS = ("ollama", "openai", "anthropic", "chatgpt")
KEYS = {"openai": "OPENAI_API_KEY", "anthropic": "ANTHROPIC_API_KEY"}
MAX_BYTES = 2 * 1024 * 1024


def api_key(provider):
    name = KEYS[provider]
    file = os.getenv(name + "_FILE")
    key = (Path(file).read_text() if file else os.getenv(name, "")).strip()
    if not key:
        raise ValueError(f"Set {name} or {name}_FILE before starting a review")
    return key


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def open_request(url, payload, headers):
    req = Request(url, data=json.dumps(payload).encode(), headers={
        "Content-Type": "application/json", **headers})
    return build_opener(NoRedirect()).open(req, timeout=90)


def response_text(response):
    if response["status"] != "completed":
        raise ValueError("OpenAI response was incomplete")
    return "".join(part["text"] for message in response["output"]
                   if message["type"] == "message"
                   for part in message["content"] if part["type"] == "output_text")


def ollama_endpoint(allow_cloud):
    endpoint = os.getenv("OLLAMA_URL", "http://localhost:11434").rstrip("/")
    parts = urlsplit(endpoint)
    if parts.scheme not in {"http", "https"} or not parts.hostname or parts.username or parts.query or parts.fragment:
        raise ValueError("Invalid Ollama endpoint")
    local = parts.hostname in {"127.0.0.1", "::1", "localhost"} or (
        endpoint == "http://ollama:11434" and os.getenv("CME_COMPOSE_OLLAMA") == "1")
    if not local and not allow_cloud:
        raise ValueError(f"Remote Ollama host {parts.hostname} requires --allow-cloud")
    return endpoint


def generate(provider, model, system, content, profile="default"):
    messages = [{"role": "system", "content": system},
                {"role": "user", "content": content}]
    try:
        if provider == "ollama":
            url = os.getenv("OLLAMA_URL", "http://localhost:11434") + "/api/chat"
            payload = {"model": model, "stream": False, "format": "json",
                       "options": {"temperature": 0}, "messages": messages}
            with open_request(url, payload, {}) as response:
                return read_json(response)["message"]["content"]
        if provider == "anthropic":
            headers = {"x-api-key": api_key(provider), "anthropic-version": "2023-06-01"}
            payload = {"model": model, "max_tokens": 1200, "system": system, "messages": messages[1:]}
            with open_request("https://api.anthropic.com/v1/messages", payload, headers) as response:
                result = read_json(response)
                if result["stop_reason"] != "end_turn":
                    raise ValueError("Anthropic response was incomplete")
                return "".join(block["text"] for block in result["content"] if block["type"] == "text")

        plan = provider == "chatgpt"
        if plan:
            from chatgpt_auth import access_token
            key = access_token(profile)
        else:
            key = api_key(provider)
        payload = {"model": model, "input": messages, "store": False, "stream": plan}
        if not plan:
            payload["text"] = {"format": {"type": "json_object"}}
            payload["max_output_tokens"] = 2000
        with open_request("https://api.openai.com/v1/responses", payload,
                          {"Authorization": "Bearer " + key}) as response:
            if not plan:
                return response_text(read_json(response))
            total = 0
            while line := response.readline(MAX_BYTES + 1):
                total += len(line)
                if total > MAX_BYTES:
                    raise ValueError("Model response exceeded size limit")
                if not line.startswith(b"data:") or line[5:].strip() == b"[DONE]":
                    continue
                event = json.loads(line[5:])
                if event["type"] == "response.completed":
                    return response_text(event["response"])
                if event["type"] in ("response.failed", "response.incomplete", "error"):
                    raise ValueError("ChatGPT inference failed. Check model eligibility and plan limits.")
            raise ValueError("ChatGPT stream ended before completion")
    except HTTPError as exc:
        raise HTTPError("", exc.code, f"{provider} request failed", {}, None) from None


def read_json(response):
    body = response.read(MAX_BYTES + 1)
    if len(body) > MAX_BYTES:
        raise ValueError("Model response exceeded size limit")
    return json.loads(body)
