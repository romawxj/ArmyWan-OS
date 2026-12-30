# Blender MCP for DeepSeek Harness

A standalone [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) profile bundle that connects DSH to the official [Blender Lab MCP server](https://projects.blender.org/lab/blender_mcp) for a running Blender instance.

The data flow is:

```text
DSH (dsh-mcp-client)  ⇐ MCP/stdio ⇒  blender-mcp  ⇐ TCP 127.0.0.1:9876 ⇒  Blender Lab MCP add-on
```

The bundle inserts one `@deepseek-ai/dsh-mcp-client` row with `serverName: blender` and the endpoint environment variables read by the upstream server. The upstream server publishes its tools to DSH as `mcp__blender__<tool>`.

## Requirements

- **Blender 5.1 or newer** with the official **MCP** extension from Blender Lab installed and enabled. Its TCP server must be running and listening on `127.0.0.1:9876` (the default). In Blender, open the extension preferences and start the MCP server, or enable Auto Start.
- The upstream **MCP server** installed so that `blender-mcp` is on `PATH`. Tested with `blender-mcp` 1.0.2, which requires Python 3.10+.

  ```sh
  pip install "git+https://projects.blender.org/lab/blender_mcp.git#subdirectory=mcp"
  ```

  Alternatively, with [uv](https://docs.astral.sh/uv/):

  ```sh
  uv tool install "git+https://projects.blender.org/lab/blender_mcp.git#subdirectory=mcp"
  ```

  With `uv tool install`, make sure the tool's bin directory is on `PATH`, then check that `blender-mcp` resolves.
- **DeepSeek Harness** `0.3.0-rc.2` or newer in the `0.3.x` range (declared through `engines.dsh`).

## Install

1. Clone this repository and keep the checkout on disk (a local DSH plugin links the directory; it is not copied).
2. In DSH open **Plugins** → **Add plugin** and choose the repository directory, or install it through the `plugin_manager` tool with `action: install_bundle` and the repository directory as `target`.
3. Enable **Blender MCP** in **Plugins** if the row is not already enabled, then start a new session.

If `blender-mcp` was not on `PATH` when the plugin was first activated, install the server, then disable and re-enable the plugin so it can spawn the newly available command.

## Tools

The upstream server owns the tool list. With `blender-mcp` 1.0.2 it exposes 26 tools, including:

- `execute_blender_code` and `execute_blender_code_for_cli` — execute Python code in the connected Blender instance, or in a background Blender process for a given `.blend` file.
- `get_objects_summary`, `get_object_detail_summary`, `get_blendfile_summary_*` — inspect the current scene, objects, and `.blend` file state.
- `get_python_api_docs`, `search_api_docs`, `search_manual_docs` — search the Blender Python API and user manual bundled with the server.
- `get_screenshot_of_window_as_image`, `get_screenshot_of_area_as_image`, `get_screenshot_of_window_as_json` — capture the window or an area as an image, or read the layout as JSON.
- `render_thumbnail_to_path`, `render_viewport_to_path` — render to a file on disk.
- `jump_to_tab_*`, `jump_to_view3d_*` — move focus in the Blender UI.

For `execute_blender_code`, assign a JSON-serialisable dict to a variable named `result`:

```python
import bpy
result = {"scene": bpy.context.scene.name, "objects": len(bpy.data.objects)}
```

## Configuration

- `BLENDER_MCP_HOST` is set to `127.0.0.1` and `BLENDER_MCP_PORT` to `9876` in `cordis.patch.yml`. The upstream server reads these variables. Change them in the patch and re-enable the plugin to use another endpoint.
- `failOnStartupError: true` rejects the plugin row when `blender-mcp` cannot be started. The plugin has no connection timeout of its own for Blender: the MCP server process starts and lists its tools even while Blender is closed, and an individual tool call fails when the add-on socket is unreachable.
- Tool calls use the `dsh-mcp-client` default timeout of 60 seconds. Long renders may exceed it; add `toolCallTimeoutMs` to the `config` block in `cordis.patch.yml` if you need a longer budget.
- Disable or remove **Blender MCP** in **Plugins** to remove the connection. Blender's add-on server keeps running independently.

## Verification

Tested by the author with DeepSeek Harness 0.3.0-rc.2, Blender 5.3.1, and `blender-mcp` 1.0.2: the plugin activates, all 26 tools appear as `mcp__blender__*`, and `mcp__blender__execute_blender_code` returns data from the open Blender scene.

To check the Blender side without DSH, start Blender's add-on server and send one JSON request followed by a NUL byte (`\0`) to `127.0.0.1:9876`:

```json
{"type":"execute","code":"import bpy\nresult = {'blender': bpy.app.version_string}","strict_json":true}
```

The add-on replies with a NUL-terminated JSON object containing `status` and `result`.

## Limitations

- Blender must stay open with the add-on's MCP server running. Closing Blender or stopping its server makes tool calls fail until it is started again.
- The `blender-mcp` command must be available on `PATH` for the DSH process. A server installed only inside another environment that DSH cannot see will not start.
- This repository is a DSH connector only. It does not contain or modify the Blender add-on or the upstream MCP server; the tools, their behavior, and their maturity belong to the upstream project.
- Only DSH 0.3.0-rc.2 has been verified. Other DSH versions are outside the declared `engines.dsh` range.

## License

This bundle is released under the [MIT License](LICENSE). The Blender Lab MCP add-on and `blender-mcp` server are separate projects under GPL-3.0-or-later and are not bundled here.

## Links

- Upstream project: <https://projects.blender.org/lab/blender_mcp>
- Blender Lab MCP documentation: <https://www.blender.org/lab/mcp-server/>
- Upstream tool listing: <https://projects.blender.org/lab/blender_mcp/src/branch/main/readme_tools.rst>
