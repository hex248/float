import {
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  NeutralToneMapping,
  type Object3D,
  OrthographicCamera,
  PCFShadowMap,
  PlaneGeometry,
  Scene,
  ShadowMaterial,
  WebGLRenderer,
} from "three";

const SUN_DISTANCE = Math.hypot(-5, 7, 5.5);

export type View = { width: number; height: number; tilt: number; shadow: string };

// one renderer draws every piece of clay on the page, and each is copied to its own canvas
export class Stage {
  // antialiasing is left off, as some drivers copy the picture before it has been smoothed and lose the
  // clay. canvases are drawn larger than they are shown instead
  readonly renderer = new WebGLRenderer({ alpha: true, antialias: false });
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera();
  private readonly holder = new Group();
  private readonly sun = new DirectionalLight("#fff1dc", 3.4);
  private readonly floor = new Mesh(new PlaneGeometry(60, 60), new ShadowMaterial({ opacity: 0.24 }));

  constructor() {
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.setClearColor(0xffffff, 0);
    this.sun.position.set(-5, 7, 5.5);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.radius = 9;
    this.sun.shadow.normalBias = 0.012;
    this.floor.receiveShadow = true;
    this.floor.position.z = -0.02;
    this.holder.add(this.floor);
    const rim = new DirectionalLight("#9db8ff", 0.7);
    rim.position.set(6, -3, 4);
    this.scene.add(this.sun, rim, new HemisphereLight("#ffffff", "#ffb8a0", 1.25), this.holder);
  }

  // width and height are in clay units, and the canvas decides how many pixels they get
  draw(subject: Object3D, view: View, canvas: HTMLCanvasElement): void {
    const { width, height, tilt, shadow } = view;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(canvas.width, canvas.height, false);
    Object.assign(this.camera, {
      left: -width / 2,
      right: width / 2,
      top: height / 2,
      bottom: -height / 2,
      near: 0.1,
      far: 60,
    });
    this.camera.position.set(0, 0, 30);
    this.camera.updateProjectionMatrix();
    const reach = Math.hypot(width, height) / 2;
    // far enough back that the corners of something wide are still in front of it
    this.sun.position.setLength(Math.max(SUN_DISTANCE, reach * 1.6));
    Object.assign(this.sun.shadow.camera, {
      left: -reach,
      right: reach,
      top: reach,
      bottom: -reach,
      near: 0.1,
      far: Math.max(40, reach * 4),
    });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.floor.material.color = new Color(shadow);
    this.holder.rotation.x = tilt;
    this.holder.add(subject);
    this.renderer.render(this.scene, this.camera);
    this.holder.remove(subject);
    const context = canvas.getContext("2d");
    context?.clearRect(0, 0, canvas.width, canvas.height);
    context?.drawImage(this.renderer.domElement, 0, 0);
  }
}
