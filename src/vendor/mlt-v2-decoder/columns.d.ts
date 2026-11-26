export declare enum MltGeometryType {
    Point = 0,
    LineString = 1,
    Polygon = 2,
    MultiPoint = 3,
    MultiLineString = 4,
    MultiPolygon = 5,
    Mesh = 6
}
export type HeightMode = "absolute" | "relativeToGround";
export type MltHeightMode = HeightMode;
export type MltGeometryLayout = "outlines" | "tessPolygons" | "tessPolygonsWithOutlines" | "meshes";
export interface MltGeometryColumns {
    readonly types: Uint8Array;
    readonly layout: MltGeometryLayout;
    readonly meshes?: true;
    readonly dimension: 2 | 3;
    readonly vertices: Int32Array;
    readonly geometryOffsets?: Uint32Array;
    readonly partOffsets?: Uint32Array;
    readonly ringOffsets?: Uint32Array;
    readonly triangleOffsets?: Uint32Array;
    readonly indexBuffer?: Uint32Array;
    readonly zStep?: number;
    readonly heightMode?: HeightMode;
}
export type MltIdColumn = {
    readonly kind: "u32";
    readonly present?: Uint8Array;
    readonly values: Uint32Array;
} | {
    readonly kind: "u64";
    readonly present?: Uint8Array;
    readonly values: BigUint64Array;
};
export interface MltScalarPropertyColumn<K extends string, A> {
    readonly name: string;
    readonly kind: K;
    readonly present?: Uint8Array;
    readonly values: A;
}
export type MltStringPropertyColumn = {
    readonly name: string;
    readonly kind: "str";
    readonly present?: Uint8Array;
    readonly values: readonly string[];
} | {
    readonly name: string;
    readonly kind: "strDict";
    readonly present?: Uint8Array;
    readonly codes: Uint32Array;
    readonly dictionary: readonly string[];
};
export type MltPropertyColumn = MltScalarPropertyColumn<"bool", Uint8Array> | MltScalarPropertyColumn<"i8", Int8Array> | MltScalarPropertyColumn<"u8", Uint8Array> | MltScalarPropertyColumn<"i32", Int32Array> | MltScalarPropertyColumn<"u32", Uint32Array> | MltScalarPropertyColumn<"i64", BigInt64Array> | MltScalarPropertyColumn<"u64", BigUint64Array> | MltScalarPropertyColumn<"f32", Float32Array> | MltScalarPropertyColumn<"f64", Float64Array> | MltStringPropertyColumn;
export type MltMValueScope = "vertex" | "triangle";
export interface MltScalarMValueColumn<K extends string, A> {
    readonly name: string;
    readonly scope: MltMValueScope;
    readonly kind: K;
    readonly present?: Uint8Array;
    readonly offsets: Uint32Array;
    readonly values: A;
}
export type MltStringMValueColumn = {
    readonly name: string;
    readonly scope: MltMValueScope;
    readonly kind: "str";
    readonly present?: Uint8Array;
    readonly offsets: Uint32Array;
    readonly values: readonly string[];
} | {
    readonly name: string;
    readonly scope: MltMValueScope;
    readonly kind: "strDict";
    readonly present?: Uint8Array;
    readonly offsets: Uint32Array;
    readonly codes: Uint32Array;
    readonly dictionary: readonly string[];
};
export type MltMValueColumn = MltScalarMValueColumn<"bool", Uint8Array> | MltScalarMValueColumn<"i8", Int8Array> | MltScalarMValueColumn<"u8", Uint8Array> | MltScalarMValueColumn<"i32", Int32Array> | MltScalarMValueColumn<"u32", Uint32Array> | MltScalarMValueColumn<"i64", BigInt64Array> | MltScalarMValueColumn<"u64", BigUint64Array> | MltScalarMValueColumn<"f32", Float32Array> | MltScalarMValueColumn<"f64", Float64Array> | MltStringMValueColumn;
export interface MltNestedColumn {
    readonly name: string;
    readonly present?: Uint8Array;
    readonly values: readonly unknown[];
}
export interface MltColumnLayer {
    readonly name: string;
    readonly extent: number;
    readonly version: 1 | 2;
    readonly featureCount: number;
    readonly geometry: MltGeometryColumns;
    readonly ids?: MltIdColumn;
    readonly properties: readonly MltPropertyColumn[];
    readonly nested?: readonly MltNestedColumn[];
    readonly vertexValues: readonly MltMValueColumn[];
    readonly triangleValues: readonly MltMValueColumn[];
    readonly mValues: readonly MltMValueColumn[];
}
export interface MltColumnTile {
    readonly layers: readonly MltColumnLayer[];
}
export interface DecodeTileColumnsOptions {
    readonly layers?: readonly string[];
    readonly maxBytes?: number;
    readonly includeNested?: boolean;
}
export declare function decodeTileColumns(data: Uint8Array, options?: DecodeTileColumnsOptions): MltColumnTile;
export declare function isMeshes(geometry: MltGeometryColumns): boolean;
