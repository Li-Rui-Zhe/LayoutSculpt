"""Revalidate the application entry without disabling model/asset caching."""

from pathlib import Path

from fastapi.staticfiles import StaticFiles


class FrontendFiles(StaticFiles):
    async def check_config(self):
        # The API can start before the first build. Let normal file lookup
        # return 404 until Vite publishes the directory.
        if self.directory and not Path(self.directory).exists():
            return
        await super().check_config()

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if path in {".", "", "index.html"} or response.headers.get(
            "content-type", ""
        ).startswith("text/html"):
            response.headers["Cache-Control"] = "no-store"
        return response
