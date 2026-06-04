// Minimal type declarations for d3-delaunay v6
declare module 'd3-delaunay' {
  export class Delaunay {
    static from(points: Iterable<[number, number]>): Delaunay;
    readonly points: Float64Array;
    readonly triangles: Uint32Array;
    readonly halfedges: Int32Array;
    voronoi(bounds?: [number, number, number, number]): Voronoi;
  }

  export class Voronoi {
    cellPolygon(i: number): [number, number][] | null;
    contains(i: number, x: number, y: number): boolean;
  }
}
