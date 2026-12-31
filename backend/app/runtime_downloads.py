"""Verified downloads and bounded extraction; no remote scripts or shell strings."""

import asyncio
import base64
import hashlib
import json
import os
import shutil
import stat
import tarfile
import zipfile
from pathlib import Path, PurePosixPath
from urllib.parse import urlparse

import httpx

from .network import windows_system_proxies
from .public_errors import diagnostic

HOSTS = {"registry.npmjs.org"}


class InstallError(RuntimeError):
    """Only expose codes from the local message catalog."""

    def __init__(self, code):
        self.code = code
        super().__init__(diagnostic(code))


def trusted_url(url, hosts=HOSTS):
    parsed = urlparse(url)
    if (
        parsed.scheme != "https"
        or parsed.hostname not in hosts
        or parsed.username
        or parsed.password
        or parsed.port not in (None, 443)
    ):
        raise InstallError("installSource")
    return url


class Downloads:
    def __init__(self, root, *, hosts=HOSTS):
        self.hosts = hosts
        self.root = Path(root)
        self.transport = None

    def client(self):
        proxy = None
        if self.transport is None and not any(
            os.getenv(k)
            for k in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy")
        ):
            proxy = windows_system_proxies().get("HTTPS_PROXY")
        return httpx.AsyncClient(
            transport=self.transport,
            proxy=proxy,
            trust_env=self.transport is None,
            timeout=httpx.Timeout(45, connect=15),
            follow_redirects=False,
            headers={
                "User-Agent": "LayoutSculpt-runtime",
                "Accept": "application/json",
            },
        )

    async def _response(self, client, url):
        for _ in range(6):
            trusted_url(url, self.hosts)
            response = await client.send(client.build_request("GET", url), stream=True)
            if response.status_code in (301, 302, 303, 307, 308):
                target = response.headers.get("location", "")
                await response.aclose()
                # Only fully qualified HTTPS redirects to allowlisted hosts.
                url = trusted_url(target, self.hosts)
                continue
            if response.status_code != 200:
                await response.aclose()
                raise InstallError("installNetwork")
            return response
        raise InstallError("installRedirects")

    async def metadata(self, url, *, limit=2 * 1024 * 1024, raw=False):
        async with asyncio.timeout(30), self.client() as client:
            response = await self._response(client, url)
            try:
                content = bytearray()
                async for chunk in response.aiter_bytes():
                    content.extend(chunk)
                    if len(content) > limit:
                        raise InstallError("installMetadata")
                return bytes(content).decode("utf-8") if raw else json.loads(content)
            finally:
                await response.aclose()

    async def archive(self, url, integrity, progress, *, limit=300 * 1024 * 1024):
        algorithm, _, encoded = integrity.partition("-")
        if algorithm not in {"sha256", "sha512"}:
            raise InstallError("installNoChecksum")
        try:
            expected = base64.b64decode(encoded, validate=True)
        except ValueError:
            raise InstallError("installChecksum") from None
        if len(expected) != hashlib.new(algorithm).digest_size:
            raise InstallError("installChecksum")
        identity = hashlib.sha256((url + integrity).encode()).hexdigest()
        folder = self.root / "downloads"
        folder.mkdir(parents=True, exist_ok=True)
        final, partial = folder / identity, folder / (identity + ".partial")

        def valid(path):
            if not path.is_file() or path.stat().st_size > limit:
                return False
            digest = hashlib.new(algorithm)
            with path.open("rb") as stream:
                while data := stream.read(1024 * 1024):
                    digest.update(data)
            return digest.digest() == expected

        if await asyncio.to_thread(valid, final):
            await progress(final.stat().st_size, final.stat().st_size)
            return final
        try:
            digest = hashlib.new(algorithm)
            async with asyncio.timeout(600), self.client() as client:
                response = await self._response(client, url)
                try:
                    total = int(response.headers.get("content-length", "0")) or None
                    if total and total > limit:
                        raise InstallError("installSize")
                    count = 0
                    with partial.open("wb") as stream:
                        async for chunk in response.aiter_bytes(256 * 1024):
                            count += len(chunk)
                            if count > limit:
                                raise InstallError("installSize")
                            stream.write(chunk)
                            digest.update(chunk)
                            await progress(count, total)
                    if digest.digest() != expected:
                        raise InstallError("installIntegrity")
                    os.replace(partial, final)
                    return final
                finally:
                    await response.aclose()
        finally:
            partial.unlink(missing_ok=True)


def extract_archive(archive, target, *, archive_type="tar", limit=1024 * 1024 * 1024):
    """Only regular files/dirs; never follow archive links or extract special files."""
    target = Path(target).resolve()
    target.mkdir(parents=True, exist_ok=True)
    size, count = 0, 0

    def destination(name, length):
        nonlocal size, count
        path = PurePosixPath(name.replace("\\", "/"))
        if (
            path.is_absolute()
            or ".." in path.parts
            or any(":" in p for p in path.parts)
        ):
            raise InstallError("installUnsafePath")
        result = (target / Path(*path.parts)).resolve()
        if not result.is_relative_to(target):
            raise InstallError("installOutsidePath")
        size += length
        count += 1
        if size > limit or count > 20000:
            raise InstallError("installExtractSize")
        result.parent.mkdir(parents=True, exist_ok=True)
        return result

    if archive_type == "zip":
        with zipfile.ZipFile(archive) as source:
            for member in source.infolist():
                if member.is_dir():
                    continue
                if stat.S_ISLNK(member.external_attr >> 16):
                    raise InstallError("installLink")
                output = destination(member.filename, member.file_size)
                with source.open(member) as incoming, output.open("wb") as outgoing:
                    shutil.copyfileobj(incoming, outgoing)
    else:
        with tarfile.open(archive, "r:gz") as source:
            for member in source:
                if member.isdir() or member.issym() or member.islnk():
                    continue
                if not member.isfile():
                    raise InstallError("installFile")
                output = destination(member.name, member.size)
                with (
                    source.extractfile(member) as incoming,
                    output.open("wb") as outgoing,
                ):
                    shutil.copyfileobj(incoming, outgoing)
                output.chmod(0o755 if member.mode & 0o111 else 0o644)
