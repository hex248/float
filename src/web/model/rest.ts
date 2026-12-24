import { BufferAttribute, Matrix4, type Mesh, Triangle, Vector3 } from "three";

// where the surface is before any animation or shader moves it, so that marks stay on it however it moves
export const REST_ATTRIBUTE = "floatRest";

export type Corners = [number, number, number];

const toTriangle = (corners: Corners, place: (corner: number) => Vector3): Triangle => {
  const [a, b, c] = corners;
  return new Triangle(place(a), place(b), place(c));
};

export class RestPose {
  private readonly matrices = new Map<Mesh, Matrix4>();

  constructor(meshes: Mesh[]) {
    const position = new Vector3();
    for (const mesh of meshes) {
      this.matrices.set(mesh, mesh.matrixWorld.clone());
      if (mesh.geometry.hasAttribute(REST_ATTRIBUTE)) continue;
      const { count } = mesh.geometry.getAttribute("position");
      const positions = new Float32Array(count * 3);
      for (let index = 0; index < count; index++) {
        mesh.getVertexPosition(index, position).toArray(positions, index * 3);
      }
      mesh.geometry.setAttribute(REST_ATTRIBUTE, new BufferAttribute(positions, 3));
    }
  }

  matrixOf(mesh: Mesh): Matrix4 {
    return this.matrices.get(mesh) ?? mesh.matrixWorld;
  }

  triangle(mesh: Mesh, corners: Corners): Triangle {
    const positions = mesh.geometry.getAttribute(REST_ATTRIBUTE);
    const matrix = this.matrixOf(mesh);
    return toTriangle(corners, (corner) =>
      new Vector3().fromBufferAttribute(positions, corner).applyMatrix4(matrix),
    );
  }
}

export const posedTriangle = (mesh: Mesh, corners: Corners): Triangle =>
  toTriangle(corners, (corner) =>
    mesh.getVertexPosition(corner, new Vector3()).applyMatrix4(mesh.matrixWorld),
  );

export const pointOn = ({ a, b, c }: Triangle, weights: Vector3): Vector3 =>
  new Vector3().addScaledVector(a, weights.x).addScaledVector(b, weights.y).addScaledVector(c, weights.z);

// turns directions as they are in one pose of a triangle into how they are in another
export function rotationBetween(from: Triangle, to: Triangle): Matrix4 {
  const frame = (triangle: Triangle) => {
    const along = triangle.b.clone().sub(triangle.a).normalize();
    const normal = triangle.getNormal(new Vector3());
    return new Matrix4().makeBasis(along, normal.clone().cross(along), normal);
  };
  return frame(to).multiply(frame(from).transpose());
}
