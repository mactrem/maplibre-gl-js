import {createLayout, type StructArrayLayout} from '../../util/struct_array.ts';

/**
 * Packed 12-byte mesh vertex: feature anchor `(x, y)` in tile units, followed by anchor-relative
 * `(dx, dy, z)` in bucket `units` and the unsigned 16-bit palette color index in `a_pos.w`.
 */
export const meshAttributes: StructArrayLayout = createLayout([
    {name: 'a_anchor', components: 2, type: 'Int16'},
    {name: 'a_pos', components: 4, type: 'Int16'}
], 4);
