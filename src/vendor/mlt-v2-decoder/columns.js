import { decodeRawTileLayers } from "./decoding/v2/layer";
export var MltGeometryType;
(function (MltGeometryType) {
    MltGeometryType[MltGeometryType["Point"] = 0] = "Point";
    MltGeometryType[MltGeometryType["LineString"] = 1] = "LineString";
    MltGeometryType[MltGeometryType["Polygon"] = 2] = "Polygon";
    MltGeometryType[MltGeometryType["MultiPoint"] = 3] = "MultiPoint";
    MltGeometryType[MltGeometryType["MultiLineString"] = 4] = "MultiLineString";
    MltGeometryType[MltGeometryType["MultiPolygon"] = 5] = "MultiPolygon";
    MltGeometryType[MltGeometryType["Mesh"] = 6] = "Mesh";
})(MltGeometryType || (MltGeometryType = {}));
export function decodeTileColumns(data, options) {
    return { layers: decodeRawTileLayers(data, options) };
}
export function isMeshes(geometry) {
    return geometry.layout === "meshes" || geometry.meshes === true || geometry.types[0] === MltGeometryType.Mesh;
}
