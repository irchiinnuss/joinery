"""Authenticated HTTPS client for a user-managed Google Colab Asset Factory worker."""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any


class ColabError(RuntimeError):
    """Actionable failure talking to the user's Google Colab runtime."""


class ColabUnavailableError(ColabError):
    """Raised when the Colab runtime is disconnected, expired, or unreachable."""


class ColabClient:
    """Thin authenticated client over the Colab worker HTTP API."""

    def __init__(self, endpoint_url: str, auth_token: str, timeout: float = 30.0) -> None:
        url = endpoint_url.strip().rstrip("/")
        if not url:
            raise ColabUnavailableError(
                "No Colab worker URL configured. Start your Joinery Asset Factory "
                "Colab notebook and set endpoint_url in Joinery Add-ons settings."
            )
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in {"https", "http"} or not parsed.netloc:
            raise ColabError(f"Invalid Colab endpoint URL: {url!r}")
        if parsed.scheme == "http" and parsed.hostname not in {"127.0.0.1", "localhost"}:
            raise ColabError("Remote Colab endpoints must use HTTPS.")
        self.base_url = url
        self.token = auth_token.strip()
        self.timeout = timeout

    def _headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        headers = {"Accept": "application/json", "User-Agent": "JoineryAssetFactory/0.1"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        if extra:
            headers.update(extra)
        return headers

    def _json(
        self, method: str, path: str, body: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = self._headers({"Content-Type": "application/json"} if data is not None else None)
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            try:
                parsed = json.loads(detail)
                msg = parsed.get("detail") or parsed.get("error") or detail
            except ValueError:
                msg = detail or exc.reason
            if exc.code in {401, 403}:
                raise ColabError(
                    f"Colab authentication failed (HTTP {exc.code}): check your auth_token in Add-ons settings."
                ) from None
            if exc.code in {502, 503, 504}:
                raise ColabUnavailableError(
                    f"Colab runtime appears disconnected or restarted (HTTP {exc.code}): {msg}. "
                    "Reconnect the notebook and update endpoint_url if the tunnel URL changed."
                ) from None
            raise ColabError(f"Colab worker error (HTTP {exc.code}): {msg}") from None
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise ColabUnavailableError(
                f"Cannot reach Colab worker at {self.base_url}: {exc}. "
                "Your project still works offline; start the Colab notebook when you want to generate new assets."
            ) from None

    def health(self) -> dict[str, Any]:
        return self._json("GET", "/health")

    def submit_job(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self._json("POST", "/jobs", payload)

    def job_status(self, job_id: str) -> dict[str, Any]:
        return self._json("GET", f"/jobs/{urllib.parse.quote(job_id, safe='')}")

    def cancel_job(self, job_id: str) -> dict[str, Any]:
        return self._json("POST", f"/jobs/{urllib.parse.quote(job_id, safe='')}/cancel", {})

    def download_artifact(
        self,
        job_id: str,
        artifact_name: str,
        dest: Path,
        expected_sha256: str | None = None,
    ) -> Path:
        """Download an artifact atomically and verify SHA-256 against partial downloads."""
        url = (
            f"{self.base_url}/jobs/{urllib.parse.quote(job_id, safe='')}"
            f"/artifacts/{urllib.parse.quote(artifact_name, safe='')}"
        )
        req = urllib.request.Request(url, headers=self._headers(), method="GET")
        dest.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix=".download-", dir=dest.parent)
        tmp = Path(tmp_name)
        digest = hashlib.sha256()
        try:
            with os.fdopen(fd, "wb") as sink, urllib.request.urlopen(req, timeout=self.timeout * 4) as resp:
                while True:
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    digest.update(chunk)
                    sink.write(chunk)
            actual = digest.hexdigest()
            if expected_sha256 and actual != expected_sha256:
                raise ColabError(
                    f"Partial or corrupted download for {artifact_name}: "
                    f"expected sha256 {expected_sha256[:12]}…, got {actual[:12]}…."
                )
            os.replace(tmp, dest)
            return dest
        except Exception:
            tmp.unlink(missing_ok=True)
            raise
