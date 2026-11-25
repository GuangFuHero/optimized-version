"""Calls every tool of the MCP server against a running stack and prints what comes back.

Start the tile server and the web app, open the app in one browser tab (and press "Share view" once
for the snapshot tools), then, from map-lab/:

    uv run --project server python -m server.check_mcp --api http://localhost:18791 --web http://localhost:15791/

Images are saved under data/mcp-check/. Every style it changes is restored with undo_style.
"""

import argparse
import asyncio
import base64
import json
import struct
import sys
import time
import zlib
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from server.config import LAB_ROOT

OUT = LAB_ROOT / "data" / "mcp-check"


def decode_png(data: bytes) -> tuple[int, int, int]:
    """Width, height and the number of distinct colours of an 8-bit RGB or RGBA PNG."""
    position, idat = 8, b""
    while position < len(data):
        length, kind = struct.unpack(">I4s", data[position : position + 8])
        body = data[position + 8 : position + 8 + length]
        if kind == b"IHDR":
            width, height, depth, color_type = struct.unpack(">IIBB", body[:10])
        elif kind == b"IDAT":
            idat += body
        position += 12 + length
    assert depth == 8 and color_type in (2, 6), "only 8-bit RGB and RGBA are handled"
    bpp = 3 if color_type == 2 else 4
    raw, stride = zlib.decompress(idat), width * bpp
    previous, colours = bytearray(stride), set()
    for y in range(height):
        row = bytearray(raw[y * (stride + 1) + 1 : (y + 1) * (stride + 1)])
        filter_type = raw[y * (stride + 1)]
        for i in range(stride):
            left = row[i - bpp] if i >= bpp else 0
            up = previous[i]
            corner = previous[i - bpp] if i >= bpp else 0
            if filter_type == 1:
                row[i] = (row[i] + left) & 255
            elif filter_type == 2:
                row[i] = (row[i] + up) & 255
            elif filter_type == 3:
                row[i] = (row[i] + (left + up) // 2) & 255
            elif filter_type == 4:
                p = left + up - corner
                near = min((abs(p - left), left), (abs(p - up), up), (abs(p - corner), corner))[1]
                row[i] = (row[i] + near) & 255
        colours.update(bytes(row[i : i + 3]) for i in range(0, stride, bpp))
        previous = row
    return width, height, len(colours)


class Check:
    def __init__(self, session: ClientSession):
        self.session = session

    async def call(self, tool: str, **arguments):
        result = await self.session.call_tool(f"maplab_{tool}", arguments)
        texts = [item.text for item in result.content if item.type == "text"]
        for number, item in enumerate(i for i in result.content if i.type == "image"):
            png = base64.b64decode(item.data)
            path = OUT / f"{tool}-{int(time.time())}-{number}.png"
            path.write_bytes(png)
            width, height, colours = decode_png(png)
            print(f"  image {item.mimeType} {width}x{height}, {len(png)} bytes, {colours} distinct colours -> {path.relative_to(LAB_ROOT)}")
        return result.isError, texts

    async def show(self, tool: str, **arguments):
        print(f"{tool} {json.dumps(arguments)[:150]}")
        failed, texts = await self.call(tool, **arguments)
        for text in texts:
            print("  " + ("ERROR " if failed else "") + text.replace("\n", " ")[:300])
        return failed, texts

    async def wait_for_tab(self, done, seconds: float = 20) -> float | None:
        """Seconds until `done(state)` holds for the state the tab reports, or None."""
        started = time.time()
        while time.time() - started < seconds:
            failed, texts = await self.call("get_state")
            if not failed and done(json.loads(texts[0])):
                return time.time() - started
            await asyncio.sleep(0.5)
        return None


async def run(api: str, web: str, gpu: bool) -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    command = ["run", "--project", str(LAB_ROOT / "server"), "python", "-m", "server.mcp_server", "--api", api, "--web", web]
    params = StdioServerParameters(command="uv", args=command + (["--gpu"] if gpu else []), cwd=LAB_ROOT)
    problems = []
    async with stdio_client(params) as (read, write), ClientSession(read, write) as session:
        await session.initialize()
        check = Check(session)
        print("tools:", ", ".join(sorted(t.name for t in (await session.list_tools()).tools)))

        failed, texts = await check.show("get_state")
        if failed:
            print("  open the app in a browser tab first")
            return 1
        state = json.loads(texts[0])
        original_view = state["view"]
        await check.show("list_snapshots", limit=3)
        failed, _ = await check.show("get_snapshot", id="latest")
        if failed:
            print('  (press "Share view" in the tab to try the snapshot image)')
        await check.show("list_styles")
        _, texts = await check.show("get_style", name="light")
        before = json.loads(texts[0])

        print("-- an invalid style is refused and nothing is written")
        failed, _ = await check.show("put_style", name="light", style_json='{"version": 8, "layers": "no"}')
        problems += [] if failed else ["invalid put_style was accepted"]
        _, texts = await check.call("get_style", name="light")
        problems += [] if json.loads(texts[0]) == before else ["the refused style changed the file"]

        print("-- a layer edit reaches the open tab, and undo takes it back")
        water = next(layer for layer in before["layers"] if layer["id"] == "water")
        await check.show("set_layer_property", style="light", layer_id="water", property="fill-color", value="#ff00ff")
        _, texts = await check.call("get_style", name="light")
        problems += [] if json.loads(texts[0])["layers"][before["layers"].index(water)]["paint"]["fill-color"] == "#ff00ff" else ["edit not saved"]
        seen = await check.wait_for_tab(lambda s: "editorText" not in s and not s["dirty"])
        print(f"  the tab's editor text matched the saved file after {seen if seen is None else round(seen, 1)} s")
        await check.show("undo_style", name="light")
        _, texts = await check.call("get_style", name="light")
        problems += [] if json.loads(texts[0]) == before else ["undo did not restore the style"]
        await check.wait_for_tab(lambda s: "editorText" not in s and not s["dirty"])

        print("-- goto moves the tab, then back")
        await check.show("goto", zoom=11, latitude=24.25, longitude=121.25, bearing=20, pitch=30)
        seen = await check.wait_for_tab(lambda s: abs(s["view"]["zoom"] - 11) < 0.05)
        print(f"  the tab reported the new view after {seen if seen is None else round(seen, 1)} s")
        await check.show("goto", **original_view)

        print("-- render: the muted preset, terrain on")
        failed, _ = await check.show("render", style="muted", terrain={"on": True, "exaggeration": 2}, width=1000, height=700)
        problems += ["render failed"] if failed else []
        print("-- render with the tab's current state")
        failed, _ = await check.show("render", width=800, height=600)
        problems += ["render failed"] if failed else []
    print("PROBLEMS: " + "; ".join(problems) if problems else "all tools answered as expected")
    return 1 if problems else 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default="http://localhost:18790")
    parser.add_argument("--web", default="http://localhost:15790/")
    parser.add_argument("--gpu", action="store_true")
    options = parser.parse_args()
    sys.exit(asyncio.run(run(options.api, options.web, options.gpu)))
