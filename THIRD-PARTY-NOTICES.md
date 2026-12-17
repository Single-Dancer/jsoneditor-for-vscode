# Third-party notices

This extension bundles [jsoneditor](https://github.com/josdejong/jsoneditor)
10.4.3, Copyright (C) 2011-2026 Jos de Jong, licensed under the Apache License
2.0. Its license and notice are included in `third-party/jsoneditor/`.

The extension adapts the prebuilt bundle during the build to preserve JSON
number literals when parsing, editing, switching modes and serializing.

The prebuilt jsoneditor bundle includes the following dependencies:

| Dependency | License | License file |
| --- | --- | --- |
| `ace-builds` 1.44.0 | BSD-3-Clause | `third-party/jsoneditor-dependencies/ace-builds-LICENSE.txt` |
| `ajv` 6.15.0 | MIT | `third-party/jsoneditor-dependencies/ajv-LICENSE.txt` |
| `fast-deep-equal` 3.1.3 | MIT | `third-party/jsoneditor-dependencies/fast-deep-equal-LICENSE.txt` |
| `fast-json-stable-stringify` 2.1.0 | MIT | `third-party/jsoneditor-dependencies/fast-json-stable-stringify-LICENSE.txt` |
| `javascript-natural-sort` 0.7.1 | MIT | `third-party/jsoneditor-dependencies/javascript-natural-sort-LICENSE.txt` |
| `jmespath` 0.16.0 | Apache-2.0 | `third-party/jsoneditor-dependencies/jmespath-LICENSE.txt` |
| `json-source-map` 0.6.1 | MIT | `third-party/json-source-map/LICENSE.txt` |
| `json-schema-traverse` 0.4.1 | MIT | `third-party/jsoneditor-dependencies/json-schema-traverse-LICENSE.txt` |
| `jsonrepair` 3.15.0 | ISC | `third-party/jsoneditor-dependencies/jsonrepair-LICENSE.txt` |
| `picomodal` 3.0.0 | MIT | `third-party/jsoneditor-dependencies/picomodal-LICENSE.txt` |
| `punycode` 2.3.1 | MIT | `third-party/jsoneditor-dependencies/punycode-LICENSE.txt` |
| `vanilla-picker` 2.12.3 | ISC | `third-party/jsoneditor-dependencies/vanilla-picker-LICENSE.txt` |
| `URI.js` 4.4.1 | BSD-2-Clause | `third-party/jsoneditor-dependencies/uri-js-LICENSE.txt` |

`json-source-map` is also used directly for tree-to-source line mapping. The
dependency license files are distributed with the extension in `third-party/`.
