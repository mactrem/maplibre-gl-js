# MLT v2 Meshes decoder (vendored, temporary)

Minimal MLT v2 `Meshes` column decoder extracted from pre-release `@maplibre/mlt`
([maplibre-tile-spec](https://github.com/maplibre/maplibre-tile-spec)), sharing integer unpacking and
big-endian helpers with `@maplibre/mlt`. Only the worker imports `columns.js`.

Once `@maplibre/mlt` publishes MLT v2 support to npm, bump `@maplibre/mlt` in `package.json`, point
`src/source/vector_tile_mlt_v2.ts`, `src/source/vector_tile_mlt_mesh.ts`, and the mesh tests to
`@maplibre/mlt`, and remove this directory and its ignore entry in `eslint.config.js`.
