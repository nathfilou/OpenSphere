from __future__ import annotations
import logging
import queue
import re
import subprocess
import threading
import time
from dataclasses import dataclass

log = logging.getLogger("ct-source.runner")

# Domaine de base : labels alphanumériques + tirets, TLD >= 2 lettres.
# CertPatrol fait déjà le filtrage eTLD+1 avec --etld1 ; ce regex est une
# seconde barrière défensive pour ignorer les lignes parasites (logs, erreurs).
_DOMAIN_RE = re.compile(r"^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$")


@dataclass(frozen=True)
class CtDomain:
    domain: str
    source: str = "certpatrol"
    raw_line: str = ""


class CertPatrolRunner:
    """Lance `certpatrol` en sous-processus et pousse les domaines valides
    dans une file. Ne bloque jamais : le thread lecteur est un daemon."""

    def __init__(
        self,
        pattern: str,
        checkpoint_prefix: str = "opensphere-ct",
        binary: str = "certpatrol",
        max_queue: int = 10_000,
    ) -> None:
        self.pattern = pattern
        self.checkpoint_prefix = checkpoint_prefix
        self.binary = binary
        self.queue: queue.Queue[CtDomain] = queue.Queue(maxsize=max_queue)
        self._proc: subprocess.Popen[str] | None = None
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()

    def start(self) -> None:
        cmd = [
            self.binary,
            "--pattern", self.pattern,
            "--etld1",
            "--quiet-warnings",
            "--checkpoint-prefix", self.checkpoint_prefix,
        ]
        log.info("starting %s", " ".join(cmd))
        self._proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )
        self._thread = threading.Thread(target=self._reader_loop, daemon=True)
        self._thread.start()

    def stop(self, timeout: float = 10.0) -> None:
        self._stop.set()
        proc = self._proc
        if proc is None:
            return
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=timeout)
            except subprocess.TimeoutExpired:
                log.warning("certpatrol did not stop, killing")
                proc.kill()
        if self._thread is not None:
            self._thread.join(timeout=timeout)
        log.info("certpatrol stopped")

    def _reader_loop(self) -> None:
        assert self._proc is not None and self._proc.stdout is not None
        for line in self._proc.stdout:
            if self._stop.is_set():
                break
            raw = line.strip()
            if not raw:
                continue
            domain = raw.lower().rstrip(".")
            if not _DOMAIN_RE.match(domain):
                # Ligne de log, avertissement, domaine invalide : on ignore.
                continue
            try:
                self.queue.put_nowait(CtDomain(domain=domain, raw_line=raw))
            except queue.Full:
                log.warning("ct queue full, dropping %s", domain)
        rc = self._proc.wait()
        log.info("certpatrol exited rc=%s", rc)